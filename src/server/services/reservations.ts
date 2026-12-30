import "server-only";
import type { AppointmentSource } from "@/generated/prisma/client";
import { formatNumber } from "@/lib/rules/queue";
import { isBlocked } from "@/lib/rules/strikes";
import { canPatientCancel, checkBookingTime, wibDate } from "@/lib/rules/time";
import { AccessError } from "@/server/auth/errors";
import { authorize, type Actor } from "@/server/policies/authorize";
import { writeLog } from "./activity";
import { RuleError } from "./errors";
import { lockRecord, lockSession, type LockedSession, type Tx } from "./locks";
import { notify } from "./notifications";
import { closeRecord } from "./queue";

type Patient = { id: string; userId: string | null };

async function findActiveRecord(tx: Tx, sessionId: string, patientId: string) {
  return tx.queueRecord.findFirst({
    where: { practiceSessionId: sessionId, patientId, status: { in: ["WAITING", "CALLED", "IN_CONSULTATION"] } },
    select: { id: true, number: true },
  });
}

/** Mengambil nomor dan menyimpan semua yang menyertainya. Sesi harus sudah dikunci. */
async function issueNumber(
  tx: Tx,
  actor: Actor,
  session: LockedSession,
  patient: Patient,
  input: { source: AppointmentSource; present: boolean; now: Date },
) {
  const [taken] = await tx.$queryRaw<{ last_number: number }[]>`
    UPDATE practice_sessions
    SET last_number = last_number + 1
    WHERE id = ${session.id}::uuid AND status = 'OPEN' AND booked_count < quota + extra_quota
    RETURNING last_number`;
  if (!taken) throw new RuleError(session.status === "OPEN" ? "SESSION_FULL" : "SESSION_NOT_OPEN");

  const { clinicId } = session;
  const appointment = await tx.appointment.create({
    data: {
      clinicId,
      patientId: patient.id,
      practiceSessionId: session.id,
      source: input.source,
      createdById: actor.userId,
    },
  });
  const record = await tx.queueRecord.create({
    data: {
      clinicId,
      appointmentId: appointment.id,
      practiceSessionId: session.id,
      patientId: patient.id,
      number: taken.last_number,
      isPresent: input.present,
      checkedInAt: input.present ? input.now : null,
    },
  });
  await notify(tx, session, { id: record.id, patientUserId: patient.userId }, "RESERVED");
  await writeLog(tx, actor, {
    action: input.source === "ONLINE" ? "appointment.create_online" : "appointment.create_walk_in",
    objectType: "queue_record",
    objectId: record.id,
    toStatus: record.status,
  });
  return { recordId: record.id, number: formatNumber(session.queueLetter, record.number) };
}

/** Reservasi oleh pasien untuk dirinya sendiri. */
export async function bookOnline(tx: Tx, actor: Actor, input: { sessionId: string }) {
  authorize(actor, "appointment.create_online", { clinicId: actor.clinicId, ownerUserId: actor.userId });
  const { session, now } = await lockSession(tx, actor, input.sessionId);

  const [patient] = await tx.$queryRaw<{ id: string; userId: string; blockedUntil: Date | null }[]>`
    SELECT id, user_id AS "userId", online_blocked_until AS "blockedUntil" FROM patient_profiles
    WHERE user_id = ${actor.userId}::uuid AND clinic_id = ${actor.clinicId}::uuid FOR UPDATE`;
  if (!patient) throw new RuleError("NOT_FOUND");
  // Penonaktifan akun mengunci baris pasien yang sama, jadi hasilnya pasti terlihat di sini.
  const account = await tx.user.findUnique({ where: { id: actor.userId }, select: { isActive: true } });
  if (!account?.isActive) throw new AccessError("ACCOUNT_INACTIVE");

  // Permintaan yang terulang, misalnya karena koneksi putus, mendapat nomor yang sama.
  const existing = await findActiveRecord(tx, session.id, patient.id);
  if (existing) {
    return { recordId: existing.id, number: formatNumber(session.queueLetter, existing.number), existing: true };
  }

  if (isBlocked(patient.blockedUntil, now)) throw new RuleError("PATIENT_BLOCKED", { until: patient.blockedUntil! });
  if (session.status !== "OPEN") throw new RuleError("SESSION_NOT_OPEN");
  const problem = checkBookingTime(session.startsAt, now);
  if (problem) throw new RuleError(problem);

  const issued = await issueNumber(tx, actor, session, patient, { source: "ONLINE", present: false, now });
  return { ...issued, existing: false };
}

export type WalkInPatient = { patientId: string } | { name: string; phone: string };

/**
 * Pendaftaran oleh resepsionis. Berlaku juga untuk pasien yang diblokir dari reservasi
 * online dan yang sudah ditandai tidak hadir. Pada hari sesinya, pasien langsung
 * tercatat hadir karena ia berdiri di depan loket.
 */
export async function registerWalkIn(tx: Tx, actor: Actor, input: { sessionId: string; patient: WalkInPatient }) {
  authorize(actor, "appointment.create_walk_in", { clinicId: actor.clinicId });
  const { session, now } = await lockSession(tx, actor, input.sessionId);
  if (session.status !== "OPEN") throw new RuleError("SESSION_NOT_OPEN");

  let patient: Patient;
  if ("patientId" in input.patient) {
    const found = await tx.patientProfile.findFirst({
      where: { id: input.patient.patientId, clinicId: actor.clinicId },
      select: { id: true, userId: true },
    });
    if (!found) throw new RuleError("NOT_FOUND");
    patient = found;
    const existing = await findActiveRecord(tx, session.id, patient.id);
    if (existing) throw new RuleError("ALREADY_QUEUED", { number: formatNumber(session.queueLetter, existing.number) });
  } else {
    patient = await tx.patientProfile.create({
      data: { clinicId: actor.clinicId, name: input.patient.name, phone: input.patient.phone },
      select: { id: true, userId: true },
    });
    await writeLog(tx, actor, { action: "patient.create", objectType: "patient_profile", objectId: patient.id });
  }
  return issueNumber(tx, actor, session, patient, {
    source: "WALK_IN",
    present: wibDate(now) >= session.sessionDate,
    now,
  });
}

/** Pasien sampai 2 jam sebelum sesi. Resepsionis dan admin kapan saja, dengan alasan. */
export async function cancelAppointment(tx: Tx, actor: Actor, input: { recordId: string; reason?: string }) {
  const { session, record, now } = await lockRecord(tx, actor, input.recordId);
  const scope = authorize(actor, "appointment.cancel", {
    clinicId: session.clinicId,
    ownerUserId: record.patientUserId,
  });
  const byPatient = scope === "own";
  if (byPatient && !canPatientCancel(session.startsAt, now)) throw new RuleError("CANCEL_TOO_LATE");
  const reason = input.reason?.trim() || null;
  if (!byPatient && !reason) throw new Error("Pembatalan oleh staf wajib beralasan.");
  await closeRecord(tx, actor, { session, record, now }, "CANCELLED", {
    cancelledBy: byPatient ? "PATIENT" : "RECEPTIONIST",
    reason,
  });
}

export type PatientMatch = { id: string; name: string; phone: string; blockedUntil: Date | null };

/** Pencarian di loket. Hanya mengembalikan data yang boleh dilihat resepsionis. */
export async function searchPatients(tx: Pick<Tx, "$queryRaw">, actor: Actor, query: string): Promise<PatientMatch[]> {
  authorize(actor, "appointment.create_walk_in", { clinicId: actor.clinicId });
  const text = query.trim();
  if (text.length < 2) return [];
  const pattern = `%${text.replace(/[\\%_]/g, "\\$&")}%`;
  return tx.$queryRaw<PatientMatch[]>`
    SELECT id, name, phone,
           CASE WHEN online_blocked_until > clock_timestamp() THEN online_blocked_until END AS "blockedUntil"
    FROM patient_profiles
    WHERE clinic_id = ${actor.clinicId}::uuid AND (name ILIKE ${pattern} OR phone LIKE ${pattern})
    ORDER BY name, created_at LIMIT 8`;
}
