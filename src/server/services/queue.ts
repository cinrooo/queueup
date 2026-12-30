import "server-only";
import type { CancelledBy, Prisma, QueueStatus } from "@/generated/prisma/client";
import { formatNumber, isActive, QUEUE_TRANSITIONS } from "@/lib/rules/queue";
import { isCallGraceOver, wibDate } from "@/lib/rules/time";
import { authorize, type Actor } from "@/server/policies/authorize";
import type { Action } from "@/server/policies/permissions";
import { writeLog } from "./activity";
import { RuleError } from "./errors";
import { lockRecord, lockSession, type LockedRecord, type LockedSession, type Tx } from "./locks";
import { notify, notifyNearTurn } from "./notifications";
import { applyStrike } from "./strikes";

type Locked = { session: LockedSession; record: LockedRecord; now: Date };

const authorizeSession = (actor: Actor, action: Action, session: LockedSession) =>
  authorize(actor, action, { clinicId: session.clinicId, doctorUserId: session.doctorUserId });

/** Satu-satunya tempat yang mengubah status nomor, selalu bersama activity log-nya. */
async function moveRecord(
  tx: Tx,
  actor: Actor,
  { session, record }: Pick<Locked, "session" | "record">,
  action: string,
  to: QueueStatus,
  data: Omit<Prisma.QueueRecordUncheckedUpdateInput, "status">,
  reason: string | null = null,
) {
  // Panggil ulang dan check-in tidak mengubah status, tetapi nomor yang sudah berakhir
  // tidak boleh disentuh lagi dengan alasan apa pun.
  const stays = to === record.status && isActive(record.status);
  if (!stays && !QUEUE_TRANSITIONS[record.status].includes(to)) throw new RuleError("STATUS_CHANGED");
  await tx.queueRecord.update({ where: { id: record.id }, data: { ...data, status: to } });
  await writeLog(tx, actor, {
    action,
    objectType: "queue_record",
    objectId: record.id,
    fromStatus: record.status,
    toStatus: to,
    reason,
  });
  return formatNumber(session.queueLetter, record.number);
}

/** Sesi dibatalkan atau selesai tidak lagi dilayani, kecuali menyelesaikan konsultasi berjalan. */
function requireRunning(session: LockedSession) {
  if (session.status !== "OPEN" && session.status !== "REGISTRATION_CLOSED") throw new RuleError("SESSION_NOT_ACTIVE");
}

/** Check-in, atau "Datang kembali" bagi pasien yang tadi dilewati. */
export async function checkIn(tx: Tx, actor: Actor, input: { recordId: string }) {
  const locked = await lockRecord(tx, actor, input.recordId);
  const { session, record, now } = locked;
  authorizeSession(actor, "queue.check_in", session);
  requireRunning(session);
  if (record.status !== "WAITING") throw new RuleError("STATUS_CHANGED");
  if (record.isPresent) throw new RuleError("ALREADY_PRESENT");
  if (wibDate(now) < session.sessionDate) throw new RuleError("NOT_SESSION_DAY");
  const returning = record.skipCount > 0;
  return moveRecord(tx, actor, locked, returning ? "queue.return" : "queue.check_in", "WAITING", {
    isPresent: true,
    // Kedatangan pertama tetap tersimpan saat pasien datang kembali.
    ...(returning ? {} : { checkedInAt: now }),
  });
}

/** Memanggil nomor terkecil yang tercatat hadir. */
export async function callNext(tx: Tx, actor: Actor, input: { sessionId: string }) {
  const { session, now } = await lockSession(tx, actor, input.sessionId);
  authorizeSession(actor, "queue.call", session);
  requireRunning(session);

  // Dokter yang sama bisa punya dua sesi. Barisnya dikunci supaya keduanya tidak memanggil serentak.
  await tx.$queryRaw`SELECT id FROM doctors WHERE id = ${session.doctorId}::uuid FOR UPDATE`;
  const [busy] = await tx.$queryRaw<{ sessionId: string }[]>`
    SELECT q.practice_session_id AS "sessionId"
    FROM queue_records q JOIN practice_sessions s ON s.id = q.practice_session_id
    WHERE s.doctor_id = ${session.doctorId}::uuid
      AND ((s.id = ${session.id}::uuid AND q.status = 'CALLED')
           OR (s.id <> ${session.id}::uuid AND q.status IN ('CALLED', 'IN_CONSULTATION')))
    ORDER BY (s.id = ${session.id}::uuid) DESC LIMIT 1`;
  if (busy) throw new RuleError(busy.sessionId === session.id ? "SOMEONE_CALLED" : "EARLIER_SESSION_BUSY");

  const [record] = await tx.$queryRaw<LockedRecord[]>`
    SELECT q.id, q.appointment_id AS "appointmentId", q.patient_id AS "patientId", p.user_id AS "patientUserId",
           q.number, q.status::text AS status, q.is_present AS "isPresent", q.call_count AS "callCount",
           q.skip_count AS "skipCount", q.called_at AS "calledAt"
    FROM queue_records q JOIN patient_profiles p ON p.id = q.patient_id
    WHERE q.practice_session_id = ${session.id}::uuid AND q.status = 'WAITING' AND q.is_present
    ORDER BY q.number LIMIT 1`;
  if (!record) throw new RuleError("NO_ONE_WAITING");

  const number = await moveRecord(tx, actor, { session, record }, "queue.call", "CALLED", { callCount: 1, calledAt: now });
  await notify(tx, session, record, "CALLED");
  await notifyNearTurn(tx, session);
  return number;
}

/** Satu kali, minimal 2 menit setelah panggilan pertama. */
export async function recall(tx: Tx, actor: Actor, input: { recordId: string }) {
  const locked = await lockRecord(tx, actor, input.recordId);
  const { session, record, now } = locked;
  authorizeSession(actor, "queue.call", session);
  requireRunning(session);
  if (record.status !== "CALLED") throw new RuleError("STATUS_CHANGED");
  if (record.callCount >= 2) throw new RuleError("ALREADY_RECALLED");
  if (!isCallGraceOver(record.calledAt!, now)) throw new RuleError("TOO_EARLY");
  const number = await moveRecord(tx, actor, locked, "queue.recall", "CALLED", { callCount: 2 });
  await notify(tx, session, record, "CALLED");
  return number;
}

/** Satu kali per nomor. Pasien tetap memegang nomornya, tetapi tercatat tidak di tempat. */
export async function skip(tx: Tx, actor: Actor, input: { recordId: string }) {
  const locked = await lockRecord(tx, actor, input.recordId);
  const { session, record, now } = locked;
  authorizeSession(actor, "queue.call", session);
  requireRunning(session);
  if (record.status !== "CALLED") throw new RuleError("STATUS_CHANGED");
  if (record.skipCount >= 1) throw new RuleError("ALREADY_SKIPPED");
  if (!isCallGraceOver(record.calledAt!, now)) throw new RuleError("TOO_EARLY");
  const number = await moveRecord(tx, actor, locked, "queue.skip", "WAITING", {
    isPresent: false,
    skipCount: 1,
    callCount: 0,
    calledAt: null,
  });
  await notify(tx, session, record, "SKIPPED");
  return number;
}

export async function startConsultation(tx: Tx, actor: Actor, input: { recordId: string }) {
  const locked = await lockRecord(tx, actor, input.recordId);
  const { session, record, now } = locked;
  authorizeSession(actor, "queue.consult", session);
  requireRunning(session);
  if (record.status !== "CALLED") throw new RuleError("STATUS_CHANGED");
  const busy = await tx.queueRecord.count({ where: { practiceSessionId: session.id, status: "IN_CONSULTATION" } });
  if (busy) throw new RuleError("SOMEONE_IN_CONSULTATION");
  return moveRecord(tx, actor, locked, "queue.start", "IN_CONSULTATION", { startedAt: now });
}

/** Tetap boleh setelah sesi dibatalkan, karena konsultasi berjalan harus diselesaikan. */
export async function finishConsultation(tx: Tx, actor: Actor, input: { recordId: string }) {
  const locked = await lockRecord(tx, actor, input.recordId);
  authorizeSession(actor, "queue.consult", locked.session);
  if (locked.record.status !== "IN_CONSULTATION") throw new RuleError("STATUS_CHANGED");
  const number = await moveRecord(tx, actor, locked, "queue.finish", "COMPLETED", { finishedAt: locked.now });
  await notifyNearTurn(tx, locked.session);
  return number;
}

/** Dari loket hanya setelah dipanggil ulang. Jalur lainnya adalah peninjauan sesi. */
export async function markNoShow(tx: Tx, actor: Actor, input: { recordId: string }) {
  const locked = await lockRecord(tx, actor, input.recordId);
  const { session, record } = locked;
  authorizeSession(actor, "queue.mark_no_show", session);
  requireRunning(session);
  if (record.status !== "CALLED") throw new RuleError("STATUS_CHANGED");
  if (record.callCount < 2) throw new RuleError("RECALL_FIRST");
  await closeRecord(tx, actor, locked, "NO_SHOW");
  await notifyNearTurn(tx, session);
}

/** Mengakhiri nomor tanpa konsultasi. Pemanggilnya sudah memeriksa izin dan syaratnya. */
export async function closeRecord(
  tx: Tx,
  actor: Actor,
  locked: Locked,
  outcome: "NO_SHOW" | "CANCELLED",
  cancellation?: { cancelledBy: CancelledBy; reason: string | null },
) {
  const { session, record, now } = locked;
  await moveRecord(
    tx,
    actor,
    locked,
    outcome === "NO_SHOW" ? "queue.no_show" : "appointment.cancel",
    outcome,
    { finishedAt: now },
    cancellation?.reason,
  );
  if (outcome === "CANCELLED") {
    await tx.appointment.update({
      where: { id: record.appointmentId },
      data: { cancelledBy: cancellation!.cancelledBy, cancelReason: cancellation!.reason },
    });
  }
  await notify(tx, session, record, outcome);
  if (outcome === "NO_SHOW") await applyStrike(tx, actor, session, record, now);
}
