import "server-only";
import type { SessionSlot } from "@/generated/prisma/client";
import { authorize, type Actor } from "@/server/policies/authorize";
import { writeLog } from "./activity";
import { explainConflicts } from "./conflicts";
import { RuleError } from "./errors";
import type { Tx } from "./locks";
import { ensureUpcomingSessions } from "./sessions";

export type ScheduleTimes = { roomId: string; startMinute: number; endMinute: number; quota: number };

const manage = (actor: Actor) => authorize(actor, "schedule.manage", { clinicId: actor.clinicId });

async function requireRoom(tx: Tx, actor: Actor, roomId: string) {
  if (!(await tx.room.count({ where: { id: roomId, clinicId: actor.clinicId } }))) throw new RuleError("NOT_FOUND");
}

export async function createSchedule(
  tx: Tx,
  actor: Actor,
  input: ScheduleTimes & { doctorId: string; dayOfWeek: number; slot: SessionSlot },
) {
  manage(actor);
  await requireRoom(tx, actor, input.roomId);
  if (!(await tx.doctor.count({ where: { id: input.doctorId, clinicId: actor.clinicId, isActive: true } }))) throw new RuleError("NOT_FOUND");
  const schedule = await explainConflicts(() => tx.doctorSchedule.create({ data: { ...input, clinicId: actor.clinicId } }));
  await writeLog(tx, actor, { action: "doctor_schedule.create", objectType: "doctor_schedule", objectId: schedule.id });
  await ensureUpcomingSessions(tx, actor.clinicId);
}

async function lockSchedule(tx: Tx, actor: Actor, scheduleId: string) {
  const [schedule] = await tx.$queryRaw<{ id: string; doctorId: string; dayOfWeek: number; slot: SessionSlot }[]>`
    SELECT id, doctor_id AS "doctorId", day_of_week::int AS "dayOfWeek", slot::text AS slot FROM doctor_schedules
    WHERE id = ${scheduleId}::uuid AND clinic_id = ${actor.clinicId}::uuid FOR UPDATE`;
  if (!schedule) throw new RuleError("NOT_FOUND");
  return schedule;
}

/** Sesi mendatang dari jadwal ini, terkunci. empty berarti belum pernah menerima reservasi. */
const lockFutureSessions = (tx: Tx, schedule: { doctorId: string; dayOfWeek: number; slot: SessionSlot }) =>
  tx.$queryRaw<{ id: string; date: string; empty: boolean }[]>`
    SELECT id, session_date::text AS date, last_number = 0 AS empty FROM practice_sessions
    WHERE doctor_id = ${schedule.doctorId}::uuid AND slot = ${schedule.slot}::session_slot
      AND extract(isodow FROM session_date) = ${schedule.dayOfWeek}::int
      AND status = 'OPEN' AND starts_at > clock_timestamp()
    ORDER BY id FOR UPDATE`;

/**
 * Hari dan sesinya tetap; untuk memindahkannya, hapus lalu buat jadwal baru. Perubahan hanya
 * berlaku untuk sesi yang belum punya reservasi. Mengembalikan jumlah sesi yang tidak diubah.
 */
export async function updateSchedule(tx: Tx, actor: Actor, input: ScheduleTimes & { scheduleId: string }) {
  manage(actor);
  await requireRoom(tx, actor, input.roomId);
  const { scheduleId, ...times } = input;
  const schedule = await lockSchedule(tx, actor, scheduleId);
  await explainConflicts(() => tx.doctorSchedule.update({ where: { id: schedule.id }, data: times }));
  const sessions = await lockFutureSessions(tx, schedule);
  for (const session of sessions.filter((item) => item.empty)) {
    await explainConflicts(() => tx.$executeRaw`
      UPDATE practice_sessions
      SET room_id = ${times.roomId}::uuid, quota = ${times.quota}::int,
          starts_at = (session_date + make_interval(mins => ${times.startMinute}::int)) AT TIME ZONE 'Asia/Jakarta',
          ends_at = (session_date + make_interval(mins => ${times.endMinute}::int)) AT TIME ZONE 'Asia/Jakarta'
      WHERE id = ${session.id}::uuid`);
  }
  // Sesi hari ini yang jam barunya sudah lewat tidak bisa lagi menerima siapa pun.
  await tx.$executeRaw`
    DELETE FROM practice_sessions
    WHERE id = ANY(${sessions.filter((item) => item.empty).map((item) => item.id)}::uuid[]) AND starts_at <= clock_timestamp()`;
  await writeLog(tx, actor, { action: "doctor_schedule.update", objectType: "doctor_schedule", objectId: schedule.id, details: { ...times } });
  return { kept: sessions.filter((item) => !item.empty).length };
}

export async function deleteSchedule(tx: Tx, actor: Actor, input: { scheduleId: string }) {
  manage(actor);
  const schedule = await lockSchedule(tx, actor, input.scheduleId);
  await tx.doctorSchedule.delete({ where: { id: schedule.id } });
  const sessions = await lockFutureSessions(tx, schedule);
  await tx.practiceSession.deleteMany({ where: { id: { in: sessions.filter((item) => item.empty).map((item) => item.id) } } });
  await writeLog(tx, actor, { action: "doctor_schedule.delete", objectType: "doctor_schedule", objectId: schedule.id });
  return { kept: sessions.filter((item) => !item.empty).length };
}
