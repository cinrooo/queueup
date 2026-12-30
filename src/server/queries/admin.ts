import "server-only";
import type { PrismaClient, SessionSlot, UserRole } from "@/generated/prisma/client";
import { formatNumber } from "@/lib/rules/queue";
import { authorize, type Actor } from "@/server/policies/authorize";

export const PAGE_SIZE = 25;

const manage = (actor: Actor) => authorize(actor, "clinic.manage", { clinicId: actor.clinicId });

export async function listDoctors(db: PrismaClient, actor: Actor) {
  manage(actor);
  const rows = await db.doctor.findMany({
    where: { clinicId: actor.clinicId },
    orderBy: [{ isActive: "desc" }, { queueLetter: "asc" }],
    select: {
      id: true, queueLetter: true, consultMinutes: true, isActive: true, specializationId: true,
      user: { select: { name: true, email: true, image: true } }, specialization: { select: { name: true } },
    },
  });
  return rows.map(({ user, specialization, queueLetter, ...row }) => ({
    ...row, letter: queueLetter, name: user.name, email: user.email, photo: user.image, specialization: specialization.name,
  }));
}
export type AdminDoctor = Awaited<ReturnType<typeof listDoctors>>[number];

export async function getClinicSetup(db: PrismaClient, actor: Actor) {
  manage(actor);
  const where = { clinicId: actor.clinicId };
  const orderBy = { name: "asc" } as const;
  const [rooms, specializations, services, hours, clinic] = await Promise.all([
    db.room.findMany({ where, orderBy, select: { id: true, name: true } }),
    db.specialization.findMany({ where, orderBy, select: { id: true, name: true } }),
    db.clinicService.findMany({ where, orderBy, select: { id: true, name: true, description: true, isActive: true } }),
    db.clinicHour.findMany({ where, orderBy: { dayOfWeek: "asc" }, select: { dayOfWeek: true, openMinute: true, closeMinute: true } }),
    db.clinic.findUniqueOrThrow({ where: { id: actor.clinicId }, select: { demoExpiresAt: true } }),
  ]);
  return { rooms, specializations, services, hours, isDemo: clinic.demoExpiresAt !== null };
}

export type ScheduleRow = {
  id: string; doctorId: string; doctorName: string; letter: string; doctorActive: boolean; roomId: string; room: string;
  dayOfWeek: number; slot: SessionSlot; startMinute: number; endMinute: number; quota: number;
};

export async function listSchedules(db: PrismaClient, actor: Actor): Promise<ScheduleRow[]> {
  authorize(actor, "schedule.manage", { clinicId: actor.clinicId });
  return db.$queryRaw<ScheduleRow[]>`
    SELECT js.id, js.doctor_id AS "doctorId", u.name AS "doctorName", d.queue_letter AS letter, d.is_active AS "doctorActive",
           js.room_id AS "roomId", r.name AS room, js.day_of_week::int AS "dayOfWeek", js.slot::text AS slot,
           js.start_minute AS "startMinute", js.end_minute AS "endMinute", js.quota
    FROM doctor_schedules js JOIN doctors d ON d.id = js.doctor_id JOIN users u ON u.id = d.user_id JOIN rooms r ON r.id = js.room_id
    WHERE js.clinic_id = ${actor.clinicId}::uuid
    ORDER BY js.day_of_week, js.start_minute, d.queue_letter`;
}

/** % dan _ di isian pencarian adalah huruf biasa, bukan pola. */
const escapeLike = (text: string) => text.replace(/[\\%_]/g, "\\$&");

export async function listAccounts(db: PrismaClient, actor: Actor, input: { search: string; role: UserRole | null; page: number }) {
  manage(actor);
  const search = input.search.trim();
  const where = {
    clinicId: actor.clinicId,
    ...(input.role && { role: input.role }),
    ...(search && {
      OR: [
        { name: { contains: escapeLike(search), mode: "insensitive" as const } },
        { email: { contains: escapeLike(search), mode: "insensitive" as const } },
      ],
    }),
  };
  const [total, rows] = await Promise.all([
    db.user.count({ where }),
    db.user.findMany({
      where, orderBy: [{ name: "asc" }, { id: "asc" }], take: PAGE_SIZE, skip: (input.page - 1) * PAGE_SIZE,
      select: { id: true, name: true, email: true, role: true, isActive: true, staff: { select: { position: true } } },
    }),
  ]);
  return { total, rows: rows.map(({ staff, ...row }) => ({ ...row, position: staff?.position ?? null })) };
}
export type AccountRow = Awaited<ReturnType<typeof listAccounts>>["rows"][number];

export type StrikeRow = {
  recordId: string; number: string; patientName: string; doctorName: string; startsAt: Date; markedAt: Date; voidedAt: Date | null;
  reason: string | null; blockedUntil: Date | null; triggeredBlock: boolean;
};

/** Ketidakhadiran reservasi online 60 hari terakhir. Walk-in tidak dihitung, jadi tidak perlu dikoreksi. */
export async function listStrikes(db: PrismaClient, actor: Actor, input: { page: number }) {
  authorize(actor, "strike.void", { clinicId: actor.clinicId });
  const rows = await db.$queryRaw<(Omit<StrikeRow, "number"> & { letter: string; rawNumber: number; total: number })[]>`
    SELECT q.id AS "recordId", d.queue_letter AS letter, q.number AS "rawNumber", p.name AS "patientName", u.name AS "doctorName",
           s.starts_at AS "startsAt", q.finished_at AS "markedAt", q.strike_voided_at AS "voidedAt",
           (SELECT l.reason FROM activity_logs l WHERE l.object_id = q.id AND l.object_type = 'queue_record' AND l.action = 'strike.void'
            ORDER BY l.created_at DESC LIMIT 1) AS reason,
           CASE WHEN p.online_blocked_until > clock_timestamp() THEN p.online_blocked_until END AS "blockedUntil",
           EXISTS (SELECT 1 FROM activity_logs l WHERE l.object_id = p.id AND l.object_type = 'patient_profile'
                   AND l.action = 'patient.block_online' AND l.details->>'queueRecordId' = q.id::text) AS "triggeredBlock",
           count(*) OVER ()::int AS total
    FROM queue_records q JOIN appointments a ON a.id = q.appointment_id
    JOIN patient_profiles p ON p.id = q.patient_id
    JOIN practice_sessions s ON s.id = q.practice_session_id
    JOIN doctors d ON d.id = s.doctor_id JOIN users u ON u.id = d.user_id
    WHERE q.clinic_id = ${actor.clinicId}::uuid AND q.status = 'NO_SHOW' AND a.source = 'ONLINE'
      AND q.finished_at > clock_timestamp() - interval '60 days'
    ORDER BY q.finished_at DESC, q.id LIMIT ${PAGE_SIZE} OFFSET ${(input.page - 1) * PAGE_SIZE}`;
  return {
    total: rows[0]?.total ?? 0,
    rows: rows.map(({ letter, rawNumber, ...row }): StrikeRow => ({ ...row, number: formatNumber(letter, rawNumber) })),
  };
}

export type LogRow = {
  id: string; createdAt: Date; action: string; actorName: string | null; actorRole: UserRole | null; subject: string | null;
  fromStatus: string | null; toStatus: string | null; reason: string | null;
};

export async function listActivity(db: PrismaClient, actor: Actor, input: { from: string; to: string; group: string | null; page: number }) {
  authorize(actor, "activity_log.view", { clinicId: actor.clinicId });
  const rows = await db.$queryRaw<(LogRow & { total: number })[]>`
    WITH chosen AS (
      SELECT l.*, count(*) OVER ()::int AS total FROM activity_logs l
      WHERE l.clinic_id = ${actor.clinicId}::uuid
        AND l.created_at >= (${input.from}::date)::timestamp AT TIME ZONE 'Asia/Jakarta'
        AND l.created_at < (${input.to}::date + 1)::timestamp AT TIME ZONE 'Asia/Jakarta'
        AND (${input.group}::text IS NULL OR l.object_type = ${input.group}::text)
      ORDER BY l.created_at DESC, l.id LIMIT ${PAGE_SIZE} OFFSET ${(input.page - 1) * PAGE_SIZE}
    )
    SELECT l.id, l.created_at AS "createdAt", l.action, au.name AS "actorName", l.actor_role::text AS "actorRole",
           l.from_status AS "fromStatus", l.to_status AS "toStatus", l.reason, l.total,
           CASE l.object_type
             WHEN 'queue_record' THEN (SELECT concat(d.queue_letter, '-', lpad(q.number::text, 3, '0'), ', ', p.name) FROM queue_records q
               JOIN patient_profiles p ON p.id = q.patient_id JOIN practice_sessions s ON s.id = q.practice_session_id
               JOIN doctors d ON d.id = s.doctor_id WHERE q.id = l.object_id)
             WHEN 'practice_session' THEN (SELECT concat(u.name, ', ', to_char(s.session_date, 'DD-MM-YYYY')) FROM practice_sessions s
               JOIN doctors d ON d.id = s.doctor_id JOIN users u ON u.id = d.user_id WHERE s.id = l.object_id)
             WHEN 'patient_profile' THEN (SELECT p.name FROM patient_profiles p WHERE p.id = l.object_id)
             WHEN 'user' THEN (SELECT u.name FROM users u WHERE u.id = l.object_id)
             WHEN 'doctor' THEN (SELECT u.name FROM doctors d JOIN users u ON u.id = d.user_id WHERE d.id = l.object_id)
             ELSE coalesce(l.details->>'to', l.details->>'name', l.details->>'from')
           END AS subject
    FROM chosen l LEFT JOIN users au ON au.id = l.actor_user_id
    ORDER BY l.created_at DESC, l.id`;
  return { total: rows[0]?.total ?? 0, rows: rows as LogRow[] };
}
