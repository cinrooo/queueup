import "server-only";
import { BLOCK_DURATION, reachesStrikeLimit } from "@/lib/rules/strikes";
import { authorize, type Actor } from "@/server/policies/authorize";
import { writeLog } from "./activity";
import { RuleError } from "./errors";
import { lockRecord, type LockedRecord, type LockedSession, type Tx } from "./locks";

/**
 * Dipanggil setelah nomor ditandai tidak hadir, di transaksi yang sama.
 * Yang dihitung hanya reservasi online, paling banyak satu per sesi.
 */
export async function applyStrike(
  tx: Tx,
  actor: Actor,
  session: LockedSession,
  record: Pick<LockedRecord, "id" | "patientId">,
  now: Date,
) {
  // Dua sesi berbeda bisa menandai pasien yang sama bersamaan.
  const [patient] = await tx.$queryRaw<{ countedFrom: Date | null; blockedUntil: Date | null }[]>`
    SELECT strikes_counted_from AS "countedFrom", online_blocked_until AS "blockedUntil"
    FROM patient_profiles WHERE id = ${record.patientId}::uuid FOR UPDATE`;

  const strikes = await tx.$queryRaw<{ recordId: string; sessionId: string; date: string }[]>`
    SELECT q.id AS "recordId", q.practice_session_id AS "sessionId", s.session_date::text AS date
    FROM queue_records q
    JOIN appointments a ON a.id = q.appointment_id
    JOIN practice_sessions s ON s.id = q.practice_session_id
    WHERE q.patient_id = ${record.patientId}::uuid AND q.status = 'NO_SHOW' AND a.source = 'ONLINE'
      AND q.strike_voided_at IS NULL
      AND (${patient!.countedFrom}::timestamptz IS NULL OR q.finished_at > ${patient!.countedFrom}::timestamptz)`;

  if (!strikes.some((strike) => strike.recordId === record.id)) return null; // Walk-in.
  const others = new Map(strikes.filter((s) => s.sessionId !== session.id).map((s) => [s.sessionId, s.date]));
  const alreadyCounted = strikes.some((s) => s.sessionId === session.id && s.recordId !== record.id);
  if (alreadyCounted || !reachesStrikeLimit([...others.values()], session.sessionDate)) return null;

  const blockedUntil = new Date(now.getTime() + BLOCK_DURATION);
  await tx.patientProfile.update({
    where: { id: record.patientId },
    data: { onlineBlockedUntil: blockedUntil, strikesCountedFrom: now },
  });
  await writeLog(tx, actor, {
    action: "patient.block_online",
    objectType: "patient_profile",
    objectId: record.patientId,
    reason: "Tiga kali tidak hadir dalam 30 hari",
    // Dibutuhkan bila admin membatalkan catatan ini, supaya hitungan bisa dikembalikan.
    details: {
      queueRecordId: record.id,
      blockedUntil: blockedUntil.toISOString(),
      previousBlockedUntil: patient!.blockedUntil?.toISOString() ?? null,
      previousCountedFrom: patient!.countedFrom?.toISOString() ?? null,
    },
  });
  return blockedUntil;
}

/**
 * Membatalkan satu catatan ketidakhadiran yang keliru. Status nomornya tetap tidak hadir.
 * Bila catatan ini yang memicu blokir, blokirnya dicabut dan titik awal hitungan kembali ke
 * nilai sebelum blokir, yang disimpan di activity log saat blokir dimulai.
 */
export async function voidStrike(tx: Tx, actor: Actor, input: { recordId: string; reason: string }) {
  const { session, record } = await lockRecord(tx, actor, input.recordId);
  authorize(actor, "strike.void", { clinicId: session.clinicId });
  const reason = input.reason.trim();
  if (!reason) throw new Error("Pembatalan catatan wajib beralasan.");
  const source = await tx.queueRecord.findUniqueOrThrow({
    where: { id: record.id },
    select: { strikeVoidedAt: true, appointment: { select: { source: true } } },
  });
  if (record.status !== "NO_SHOW" || source.strikeVoidedAt || source.appointment.source !== "ONLINE") throw new RuleError("STATUS_CHANGED");

  const [patient] = await tx.$queryRaw<{ countedFrom: Date | null; blockedUntil: Date | null; now: Date }[]>`
    SELECT strikes_counted_from AS "countedFrom", online_blocked_until AS "blockedUntil", clock_timestamp() AS now
    FROM patient_profiles WHERE id = ${record.patientId}::uuid FOR UPDATE`;
  await tx.queueRecord.update({ where: { id: record.id }, data: { strikeVoidedAt: patient!.now } });

  const block = await tx.activityLog.findFirst({
    where: { action: "patient.block_online", objectId: record.patientId, details: { path: ["queueRecordId"], equals: record.id } },
  });
  const details = block?.details as { blockedUntil: string; previousBlockedUntil: string | null; previousCountedFrom: string | null } | undefined;
  // Blokir yang lebih baru punya alasannya sendiri, jadi tidak ikut dicabut.
  const lifted = details !== undefined && patient!.blockedUntil?.toISOString() === details.blockedUntil;
  if (lifted) {
    await tx.patientProfile.update({
      where: { id: record.patientId },
      data: {
        onlineBlockedUntil: details.previousBlockedUntil && new Date(details.previousBlockedUntil),
        strikesCountedFrom: details.previousCountedFrom && new Date(details.previousCountedFrom),
      },
    });
  }
  await writeLog(tx, actor, {
    action: "strike.void", objectType: "queue_record", objectId: record.id, reason, details: { blockLifted: lifted },
  });
  return { lifted };
}
