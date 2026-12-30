import "server-only";
import type { PrismaClient, SessionStatus } from "@/generated/prisma/client";
import { isActive, reviewOutcome, SESSION_TRANSITIONS } from "@/lib/rules/queue";
import { BOOKING_WINDOW_DAYS } from "@/lib/rules/time";
import { authorize, type Actor } from "@/server/policies/authorize";
import { writeLog, type System } from "./activity";
import { RuleError } from "./errors";
import { lockRecord, lockSession, readRecords, type LockedSession, type Tx } from "./locks";
import { closeRecord } from "./queue";

const NOT_SERVED = "Tidak sempat dilayani sampai sesi berakhir";

export async function moveSession(
  tx: Tx,
  actor: Actor | System,
  session: LockedSession,
  to: SessionStatus,
  now: Date,
  reason: string | null = null,
) {
  if (!SESSION_TRANSITIONS[session.status].includes(to)) throw new RuleError("STATUS_CHANGED");
  await tx.practiceSession.update({
    where: { id: session.id },
    data: { status: to, closedAt: now, closedById: "system" in actor ? null : actor.userId },
  });
  await writeLog(tx, actor, {
    action: `session.${to.toLowerCase()}`,
    objectType: "practice_session",
    objectId: session.id,
    fromStatus: session.status,
    toStatus: to,
    reason,
  });
}

/**
 * Membuat sesi praktik dari jadwal mingguan untuk hari ini sampai 7 hari ke depan.
 * Aman dijalankan berulang dan bersamaan: yang sudah ada atau bentrok dilewati.
 */
export async function ensureUpcomingSessions(db: Pick<PrismaClient, "$executeRaw">, clinicId: string): Promise<number> {
  return db.$executeRaw`
    INSERT INTO practice_sessions (clinic_id, doctor_id, room_id, session_date, slot, starts_at, ends_at, quota)
    SELECT js.clinic_id, js.doctor_id, js.room_id, days.date, js.slot,
           (days.date + make_interval(mins => js.start_minute)) AT TIME ZONE 'Asia/Jakarta',
           (days.date + make_interval(mins => js.end_minute)) AT TIME ZONE 'Asia/Jakarta',
           js.quota
    FROM doctor_schedules js
    JOIN doctors d ON d.id = js.doctor_id AND d.is_active
    CROSS JOIN LATERAL (
      SELECT (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date + n AS date
      FROM generate_series(0, ${BOOKING_WINDOW_DAYS}::int) AS n
    ) AS days
    WHERE js.clinic_id = ${clinicId}::uuid
      AND extract(isodow FROM days.date) = js.day_of_week
      AND (days.date + make_interval(mins => js.end_minute)) AT TIME ZONE 'Asia/Jakarta' > clock_timestamp()
      AND NOT EXISTS (
        SELECT 1 FROM practice_sessions s
        WHERE s.doctor_id = js.doctor_id AND s.session_date = days.date AND s.slot = js.slot)
    ORDER BY days.date, js.doctor_id, js.slot
    -- Jadwal yang sedang diubah admin ditunggu dulu, supaya sesinya tidak dibuat dari versi lama.
    FOR SHARE OF js, d
    ON CONFLICT DO NOTHING`;
}

export async function closeRegistration(tx: Tx, actor: Actor, input: { sessionId: string }) {
  const { session, now } = await lockSession(tx, actor, input.sessionId);
  authorize(actor, "session.close", { clinicId: session.clinicId });
  await moveSession(tx, actor, session, "REGISTRATION_CLOSED", now);
}

/**
 * Menyelesaikan satu nomor saat sesi ditinjau. Hasilnya ditentukan keadaan pasien, dan
 * harus sama dengan yang dilihat resepsionis di layarnya.
 */
export async function reviewRecord(
  tx: Tx,
  actor: Actor,
  input: { recordId: string; expected: "NO_SHOW" | "CANCELLED" },
) {
  const locked = await lockRecord(tx, actor, input.recordId);
  authorize(actor, "session.close", { clinicId: locked.session.clinicId });
  if (locked.session.status !== "REGISTRATION_CLOSED") throw new RuleError("SESSION_NOT_ACTIVE");
  const outcome = reviewOutcome(locked.record);
  if (outcome !== input.expected) throw new RuleError("STATUS_CHANGED");
  await closeRecord(tx, actor, locked, outcome, { cancelledBy: "CLINIC", reason: NOT_SERVED });
}

export async function completeSession(tx: Tx, actor: Actor, input: { sessionId: string }) {
  const { session, now } = await lockSession(tx, actor, input.sessionId);
  authorize(actor, "session.close", { clinicId: session.clinicId });
  const records = await readRecords(tx, session.id);
  if (records.some((record) => isActive(record.status))) throw new RuleError("STILL_ACTIVE");
  await moveSession(tx, actor, session, "COMPLETED", now);
}

/** Dokter berhalangan. Konsultasi yang sedang berjalan dibiarkan selesai. */
export async function cancelSession(tx: Tx, actor: Actor, input: { sessionId: string; reason: string }) {
  const { session, now } = await lockSession(tx, actor, input.sessionId);
  authorize(actor, "session.cancel", { clinicId: session.clinicId });
  const reason = input.reason.trim();
  if (!reason) throw new Error("Pembatalan sesi wajib beralasan.");
  await moveSession(tx, actor, session, "CANCELLED", now, reason);
  for (const record of await readRecords(tx, session.id)) {
    if (record.status !== "WAITING" && record.status !== "CALLED") continue;
    await closeRecord(tx, actor, { session, record, now }, "CANCELLED", { cancelledBy: "CLINIC", reason });
  }
}

/**
 * Menambah kapasitas satu sesi. expectedCapacity adalah angka yang dilihat resepsionis,
 * sehingga tombol yang ditekan dua kali, atau oleh dua orang, tidak menambah dua kali.
 */
export async function addQuota(
  tx: Tx,
  actor: Actor,
  input: { sessionId: string; amount: number; reason: string; expectedCapacity: number },
) {
  const { session } = await lockSession(tx, actor, input.sessionId);
  authorize(actor, "session.add_quota", { clinicId: session.clinicId });
  const reason = input.reason.trim();
  if (!reason || !Number.isInteger(input.amount) || input.amount < 1) throw new Error("Tambahan kuota tidak sah.");
  // Hanya sesi yang masih buka yang bisa menerima pasien baru.
  if (session.status !== "OPEN") throw new RuleError("SESSION_NOT_OPEN");
  const { quota, extraQuota } = await tx.practiceSession.findUniqueOrThrow({
    where: { id: session.id },
    select: { quota: true, extraQuota: true },
  });
  const capacity = quota + extraQuota;
  if (capacity !== input.expectedCapacity) throw new RuleError("STATUS_CHANGED");
  await tx.practiceSession.update({ where: { id: session.id }, data: { extraQuota: extraQuota + input.amount } });
  await writeLog(tx, actor, {
    action: "session.add_quota",
    objectType: "practice_session",
    objectId: session.id,
    reason,
    details: { from: capacity, to: capacity + input.amount },
  });
  return capacity + input.amount;
}

/**
 * Mengatur kapasitas total satu sesi. Admin boleh menurunkannya, tetapi tidak di bawah
 * jumlah yang sudah terpakai.
 */
export async function setCapacity(
  tx: Tx,
  actor: Actor,
  input: { sessionId: string; capacity: number; reason: string; expectedCapacity: number },
) {
  const { session } = await lockSession(tx, actor, input.sessionId);
  authorize(actor, "schedule.manage", { clinicId: session.clinicId });
  const reason = input.reason.trim();
  if (!reason || !Number.isInteger(input.capacity) || input.capacity < 1) throw new Error("Kuota tidak sah.");
  if (session.status !== "OPEN") throw new RuleError("SESSION_NOT_OPEN");
  const current = await tx.practiceSession.findUniqueOrThrow({
    where: { id: session.id },
    select: { quota: true, extraQuota: true, bookedCount: true },
  });
  const before = current.quota + current.extraQuota;
  if (before !== input.expectedCapacity) throw new RuleError("STATUS_CHANGED");
  if (input.capacity < current.bookedCount) throw new RuleError("QUOTA_TOO_LOW", { minimum: current.bookedCount });
  // Kuota jadwal dipertahankan selama bisa, sehingga tambahannya tetap terlihat sebagai tambahan.
  const quota = Math.min(current.quota, input.capacity);
  await tx.practiceSession.update({ where: { id: session.id }, data: { quota, extraQuota: input.capacity - quota } });
  await writeLog(tx, actor, {
    action: "session.set_capacity", objectType: "practice_session", objectId: session.id, reason,
    details: { from: before, to: input.capacity },
  });
}

const LEAVE_REQUEST = "schedule.request_leave";
const LEAVE_DECLINE = "schedule.decline_leave";

/**
 * Pengajuan libur disimpan sebagai activity log pada sesinya, jadi tidak butuh tabel baru.
 * Ia masih menunggu selama catatan terakhirnya adalah pengajuan dan sesinya belum berakhir.
 */
async function hasPendingLeave(tx: Tx, sessionId: string) {
  const last = await tx.activityLog.findFirst({
    where: { objectId: sessionId, action: { in: [LEAVE_REQUEST, LEAVE_DECLINE] } },
    orderBy: { createdAt: "desc" },
    select: { action: true },
  });
  return last?.action === LEAVE_REQUEST;
}

/** Dokter mengajukan, admin memutuskan. Sesi dan pasiennya belum berubah sama sekali. */
export async function requestLeave(tx: Tx, actor: Actor, input: { sessionId: string; reason: string }) {
  const { session, now } = await lockSession(tx, actor, input.sessionId);
  authorize(actor, "schedule.request_leave", { clinicId: session.clinicId, doctorUserId: session.doctorUserId });
  const reason = input.reason.trim();
  if (!reason) throw new Error("Pengajuan libur wajib beralasan.");
  if (session.status !== "OPEN" && session.status !== "REGISTRATION_CLOSED") throw new RuleError("SESSION_NOT_ACTIVE");
  if (session.startsAt <= now) throw new RuleError("SESSION_STARTED");
  if (await hasPendingLeave(tx, session.id)) throw new RuleError("LEAVE_PENDING");
  await writeLog(tx, actor, { action: LEAVE_REQUEST, objectType: "practice_session", objectId: session.id, reason });
}

/** Menyetujui pengajuan berarti membatalkan sesinya lewat cancelSession. */
export async function declineLeave(tx: Tx, actor: Actor, input: { sessionId: string; reason: string }) {
  const { session } = await lockSession(tx, actor, input.sessionId);
  authorize(actor, "session.cancel", { clinicId: session.clinicId });
  const reason = input.reason.trim();
  if (!reason) throw new Error("Penolakan libur wajib beralasan.");
  if (session.status === "CANCELLED" || !(await hasPendingLeave(tx, session.id))) throw new RuleError("STATUS_CHANGED");
  await writeLog(tx, actor, { action: LEAVE_DECLINE, objectType: "practice_session", objectId: session.id, reason });
}

/**
 * Cron harian. Sesi hari sebelumnya yang lupa ditutup hanya ditutup pendaftarannya,
 * sehingga masuk daftar "Perlu ditinjau". Status pasien tidak disentuh.
 */
export async function closeForgottenSessions(db: PrismaClient): Promise<number> {
  const forgotten = await db.$queryRaw<{ id: string; clinicId: string }[]>`
    SELECT s.id, s.clinic_id AS "clinicId"
    FROM practice_sessions s JOIN clinics c ON c.id = s.clinic_id
    WHERE s.status = 'OPEN' AND c.demo_expires_at IS NULL
      AND s.ends_at < date_trunc('day', clock_timestamp() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta'`;
  let closed = 0;
  for (const { id, clinicId } of forgotten) {
    await db.$transaction(async (tx) => {
      const { session, now } = await lockSession(tx, { clinicId }, id);
      if (session.status !== "OPEN") return;
      await moveSession(tx, { system: true, clinicId }, session, "REGISTRATION_CLOSED", now, "Tidak ditutup sampai hari berganti");
      closed++;
    });
  }
  return closed;
}

/** Sesi yang pendaftarannya ditutup dan harinya sudah lewat, tetapi belum diselesaikan. */
export async function listSessionsNeedingReview(db: Pick<PrismaClient, "$queryRaw">, actor: Actor) {
  authorize(actor, "session.close", { clinicId: actor.clinicId });
  return db.$queryRaw<{ id: string; sessionDate: string; startsAt: Date; doctorName: string; letter: string; activeCount: number }[]>`
    SELECT s.id, s.session_date::text AS "sessionDate", s.starts_at AS "startsAt", u.name AS "doctorName", d.queue_letter AS letter,
           (SELECT count(*)::int FROM queue_records q
            WHERE q.practice_session_id = s.id AND q.status IN ('WAITING', 'CALLED', 'IN_CONSULTATION')) AS "activeCount"
    FROM practice_sessions s JOIN doctors d ON d.id = s.doctor_id JOIN users u ON u.id = d.user_id
    WHERE s.clinic_id = ${actor.clinicId}::uuid AND s.status = 'REGISTRATION_CLOSED'
      AND s.ends_at < date_trunc('day', clock_timestamp() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta'
    ORDER BY s.starts_at`;
}
