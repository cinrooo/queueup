import "server-only";
import { isDoctorPhoto } from "@/lib/photos";
import { authorize, type Actor } from "@/server/policies/authorize";
import { createAccount } from "./accounts";
import { writeLog } from "./activity";
import { explainConflicts } from "./conflicts";
import { RuleError } from "./errors";
import { lockSession, type Tx } from "./locks";
import { moveSession } from "./sessions";
import { requireRealClinic, writeActive } from "./staff";

export type DoctorProfile = {
  name: string;
  specializationId: string;
  queueLetter: string;
  consultMinutes: number;
  photo: string | null;
};

const manage = (actor: Actor) => authorize(actor, "clinic.manage", { clinicId: actor.clinicId });

async function checkProfile(tx: Tx, actor: Actor, input: DoctorProfile) {
  if (input.photo !== null && !isDoctorPhoto(input.photo)) throw new Error("Foto tidak dikenal.");
  const found = await tx.specialization.count({ where: { id: input.specializationId, clinicId: actor.clinicId } });
  if (!found) throw new RuleError("NOT_FOUND");
}

export async function createDoctor(tx: Tx, actor: Actor, input: DoctorProfile & { email: string; password: string }) {
  manage(actor);
  await requireRealClinic(tx, actor);
  await checkProfile(tx, actor, input);
  const { clinicId } = actor;
  return explainConflicts(async () => {
    const user = await createAccount(tx, { clinicId, name: input.name, email: input.email, password: input.password, role: "DOCTOR" });
    if (input.photo) await tx.user.update({ where: { id: user.id }, data: { image: input.photo } });
    const doctor = await tx.doctor.create({
      data: {
        clinicId, userId: user.id, specializationId: input.specializationId,
        queueLetter: input.queueLetter, consultMinutes: input.consultMinutes,
      },
    });
    await writeLog(tx, actor, { action: "doctor.create", objectType: "doctor", objectId: doctor.id });
    return doctor.id;
  });
}

export async function updateDoctor(tx: Tx, actor: Actor, input: DoctorProfile & { doctorId: string }) {
  manage(actor);
  await checkProfile(tx, actor, input);
  const doctor = await lockDoctor(tx, actor, input.doctorId);
  if (doctor.queueLetter !== input.queueLetter) {
    // Nomor yang sudah terbit ikut berganti huruf bila ini dibiarkan, termasuk di riwayat pasien.
    const issued = await tx.practiceSession.count({ where: { doctorId: doctor.id, lastNumber: { gt: 0 } } });
    if (issued) throw new RuleError("LETTER_IN_USE");
  }
  await explainConflicts(() =>
    tx.doctor.update({
      where: { id: doctor.id },
      data: { specializationId: input.specializationId, queueLetter: input.queueLetter, consultMinutes: input.consultMinutes },
    }));
  await tx.user.update({ where: { id: doctor.userId }, data: { name: input.name, image: input.photo } });
  await writeLog(tx, actor, {
    action: "doctor.update", objectType: "doctor", objectId: doctor.id,
    details: { queueLetter: input.queueLetter, consultMinutes: input.consultMinutes },
  });
}

async function lockDoctor(tx: Tx, actor: Actor, doctorId: string) {
  const [doctor] = await tx.$queryRaw<{ id: string; userId: string; queueLetter: string; isActive: boolean }[]>`
    SELECT id, user_id AS "userId", queue_letter AS "queueLetter", is_active AS "isActive" FROM doctors
    WHERE id = ${doctorId}::uuid AND clinic_id = ${actor.clinicId}::uuid FOR UPDATE`;
  if (!doctor) throw new RuleError("NOT_FOUND");
  return doctor;
}

/**
 * Menonaktifkan dokter menutup akunnya dan membersihkan sesi mendatangnya. Ditolak selama
 * masih ada pasien yang menunggu, karena pembatalan pasien harus dilakukan dengan sengaja.
 */
export async function setDoctorActive(tx: Tx, actor: Actor, input: { doctorId: string; active: boolean }) {
  manage(actor);
  await requireRealClinic(tx, actor);

  if (!input.active) {
    // Urutan kunci selalu sesi, lalu dokter, sama seperti layanan antrean.
    const sessions = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM practice_sessions
      WHERE doctor_id = ${input.doctorId}::uuid AND clinic_id = ${actor.clinicId}::uuid AND status IN ('OPEN', 'REGISTRATION_CLOSED')
      ORDER BY id FOR UPDATE`;
    for (const { id } of sessions) {
      const { session, now } = await lockSession(tx, actor, id);
      const active = await tx.queueRecord.count({
        where: { practiceSessionId: id, status: { in: ["WAITING", "CALLED", "IN_CONSULTATION"] } },
      });
      if (active || (session.startsAt <= now && session.endsAt > now)) throw new RuleError("DOCTOR_BUSY");
      if (session.startsAt > now) await dropEmptySession(tx, actor, id);
    }
  }

  const doctor = await lockDoctor(tx, actor, input.doctorId);
  if (doctor.isActive === input.active) throw new RuleError("STATUS_CHANGED");
  await tx.doctor.update({ where: { id: doctor.id }, data: { isActive: input.active } });
  if (!input.active) {
    // Sesi yang sempat dibuat dari jadwal mingguan sebelum baris dokternya terkunci.
    await tx.$executeRaw`
      DELETE FROM practice_sessions
      WHERE doctor_id = ${doctor.id}::uuid AND starts_at > clock_timestamp() AND last_number = 0 AND status = 'OPEN'`;
  }
  await writeActive(tx, actor, doctor.userId, input.active);
}

/** Sesi tanpa riwayat dihapus. Yang pernah menerbitkan nomor hanya dibatalkan. Sudah dikunci pemanggilnya. */
async function dropEmptySession(tx: Tx, actor: Actor, sessionId: string) {
  const { session, now } = await lockSession(tx, actor, sessionId);
  const used = await tx.appointment.count({ where: { practiceSessionId: sessionId } });
  if (used) await moveSession(tx, actor, session, "CANCELLED", now, "Dokter dinonaktifkan");
  else await tx.practiceSession.delete({ where: { id: sessionId } });
}
