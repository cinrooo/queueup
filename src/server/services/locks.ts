import "server-only";
import type { Prisma, QueueStatus, SessionSlot, SessionStatus } from "@/generated/prisma/client";
import type { Actor } from "@/server/policies/authorize";
import { RuleError } from "./errors";

export type Tx = Prisma.TransactionClient;

export type LockedSession = {
  id: string;
  clinicId: string;
  doctorId: string;
  doctorUserId: string;
  queueLetter: string;
  sessionDate: string;
  slot: SessionSlot;
  startsAt: Date;
  endsAt: Date;
  status: SessionStatus;
};

export type LockedRecord = {
  id: string;
  appointmentId: string;
  patientId: string;
  patientUserId: string | null;
  number: number;
  status: QueueStatus;
  isPresent: boolean;
  callCount: number;
  skipCount: number;
  calledAt: Date | null;
};

/**
 * Setiap perubahan antrean mengunci baris sesi lebih dulu. Urutan kuncinya selalu
 * sesi, dokter, lalu pasien, supaya dua transaksi tidak saling menunggu.
 * Sesi milik klinik lain diperlakukan sama seperti tidak ada.
 */
export async function lockSession(tx: Tx, actor: Pick<Actor, "clinicId">, sessionId: string) {
  const [session] = await tx.$queryRaw<LockedSession[]>`
    SELECT s.id, s.clinic_id AS "clinicId", s.doctor_id AS "doctorId", d.user_id AS "doctorUserId",
           d.queue_letter AS "queueLetter", s.session_date::text AS "sessionDate", s.slot::text AS slot,
           s.starts_at AS "startsAt", s.ends_at AS "endsAt", s.status::text AS status
    FROM practice_sessions s JOIN doctors d ON d.id = s.doctor_id
    WHERE s.id = ${sessionId}::uuid AND s.clinic_id = ${actor.clinicId}::uuid
    FOR UPDATE OF s`;
  if (!session) throw new RuleError("NOT_FOUND");
  // Dibaca setelah kunci didapat, karena transaksi ini bisa saja sempat mengantre.
  return { session, now: await databaseNow(tx) };
}

export async function lockRecord(tx: Tx, actor: Pick<Actor, "clinicId">, recordId: string) {
  // Sesi sebuah nomor tidak pernah berubah, jadi aman dibaca sebelum dikunci.
  const found = await tx.queueRecord.findFirst({
    where: { id: recordId, clinicId: actor.clinicId },
    select: { practiceSessionId: true },
  });
  if (!found) throw new RuleError("NOT_FOUND");
  const { session, now } = await lockSession(tx, actor, found.practiceSessionId);
  const [record] = await readRecords(tx, session.id, recordId);
  if (!record) throw new RuleError("NOT_FOUND");
  return { session, record, now };
}

export function readRecords(tx: Tx, sessionId: string, recordId: string | null = null) {
  return tx.$queryRaw<LockedRecord[]>`
    SELECT q.id, q.appointment_id AS "appointmentId", q.patient_id AS "patientId", p.user_id AS "patientUserId",
           q.number, q.status::text AS status, q.is_present AS "isPresent", q.call_count AS "callCount",
           q.skip_count AS "skipCount", q.called_at AS "calledAt"
    FROM queue_records q JOIN patient_profiles p ON p.id = q.patient_id
    WHERE q.practice_session_id = ${sessionId}::uuid
      AND (${recordId}::uuid IS NULL OR q.id = ${recordId}::uuid)
    ORDER BY q.number`;
}

export async function databaseNow(tx: Pick<Tx, "$queryRaw">): Promise<Date> {
  const [row] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
  return row!.now;
}
