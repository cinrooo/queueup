import "server-only";
import type { PrismaClient, QueueStatus, SessionSlot, SessionStatus } from "@/generated/prisma/client";
import { formatNumber } from "@/lib/rules/queue";
import { CALL_GRACE } from "@/lib/rules/time";
import { scopeFor, type Actor } from "@/server/policies/authorize";
import { AccessError } from "@/server/auth/errors";
import { databaseNow } from "@/server/services/locks";
import { ensureUpcomingSessions } from "@/server/services/sessions";

export type BoardRecord = {
  id: string;
  patientId: string;
  number: string;
  patientName: string;
  status: QueueStatus;
  isPresent: boolean;
  wasSkipped: boolean;
  skipUsed: boolean;
  recalled: boolean;
  walkIn: boolean;
  finishedAt: Date | null;
  /** Kapan panggil ulang dan lewati mulai boleh dipakai. */
  graceEndsAt: Date | null;
};
export type BoardSession = {
  id: string; doctorName: string; letter: string; room: string; slot: SessionSlot; startsAt: Date; endsAt: Date;
  status: SessionStatus; bookedCount: number; capacity: number; isToday: boolean; records: BoardRecord[];
};

/**
 * Antrean hari ini. Dokter hanya mendapat sesinya sendiri. Dengan sessionId, hanya sesi itu,
 * termasuk dari hari lain: dipakai saat meninjau sesi yang terlupakan.
 */
export async function getBoard(db: PrismaClient, actor: Actor, sessionId: string | null = null): Promise<{ now: Date; sessions: BoardSession[] }> {
  const scope = scopeFor(actor.role, "queue.call");
  if (!scope) throw new AccessError("FORBIDDEN");
  if (sessionId === null) await ensureUpcomingSessions(db, actor.clinicId);
  const now = await databaseNow(db);
  const sessions = await db.$queryRaw<Omit<BoardSession, "records">[]>`
    SELECT s.id, u.name AS "doctorName", d.queue_letter AS letter, r.name AS room, s.slot::text AS slot,
           s.starts_at AS "startsAt", s.ends_at AS "endsAt", s.status::text AS status,
           s.booked_count AS "bookedCount", s.quota + s.extra_quota AS capacity,
           s.session_date <= (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date AS "isToday"
    FROM practice_sessions s JOIN doctors d ON d.id = s.doctor_id JOIN users u ON u.id = d.user_id JOIN rooms r ON r.id = s.room_id
    WHERE s.clinic_id = ${actor.clinicId}::uuid
      AND (${scope === "own_doctor" ? actor.userId : null}::uuid IS NULL OR d.user_id = ${actor.userId}::uuid)
      AND (${sessionId}::uuid IS NULL OR s.id = ${sessionId}::uuid)
      AND (${sessionId}::uuid IS NOT NULL
           OR s.session_date = (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date
           OR (s.starts_at <= clock_timestamp() AND s.ends_at > clock_timestamp())
           -- Sesi demo berikutnya bisa jatuh setelah tengah malam.
           OR (s.starts_at > clock_timestamp() AND s.starts_at < clock_timestamp() + interval '6 hours'))
    ORDER BY s.starts_at, d.queue_letter`;
  const rows = await db.$queryRaw<{
    sessionId: string; id: string; patientId: string; finishedAt: Date | null; number: number; patientName: string; status: QueueStatus; isPresent: boolean;
    skipCount: number; callCount: number; calledAt: Date | null; walkIn: boolean;
  }[]>`
    SELECT q.practice_session_id AS "sessionId", q.id, q.patient_id AS "patientId", q.finished_at AS "finishedAt", q.number, p.name AS "patientName", q.status::text AS status,
           q.is_present AS "isPresent", q.skip_count AS "skipCount", q.call_count AS "callCount", q.called_at AS "calledAt",
           a.source = 'WALK_IN' AS "walkIn"
    FROM queue_records q JOIN patient_profiles p ON p.id = q.patient_id JOIN appointments a ON a.id = q.appointment_id
    WHERE q.practice_session_id = ANY(${sessions.map((session) => session.id)}::uuid[])
    ORDER BY q.number`;
  return {
    now,
    sessions: sessions.map((session) => ({
      ...session,
      records: rows.filter((row) => row.sessionId === session.id).map((row) => ({
        id: row.id,
        patientId: row.patientId,
        finishedAt: row.finishedAt,
        number: formatNumber(session.letter, row.number),
        patientName: row.patientName,
        status: row.status,
        isPresent: row.isPresent,
        wasSkipped: row.skipCount > 0 && !row.isPresent,
        skipUsed: row.skipCount > 0,
        recalled: row.callCount >= 2,
        walkIn: row.walkIn,
        graceEndsAt: row.status === "CALLED" && row.calledAt ? new Date(row.calledAt.getTime() + CALL_GRACE) : null,
      })),
    })),
  };
}

export type UpcomingSession = {
  id: string; doctorName: string; letter: string; room: string; slot: SessionSlot; startsAt: Date; endsAt: Date;
  sessionDate: string; status: SessionStatus; bookedCount: number; capacity: number;
  /** Alasan libur yang menunggu keputusan. Hanya untuk admin dan dokter yang mengajukan. */
  leaveReason: string | null;
  /** Alasan penolakan terakhir, untuk dokternya. */
  leaveDeclined: string | null;
};

/** Kapasitas hari ini sampai 7 hari ke depan. Dokter hanya mendapat sesinya sendiri. */
export async function getUpcoming(db: PrismaClient, actor: Actor): Promise<{ now: Date; sessions: UpcomingSession[] }> {
  const scope = scopeFor(actor.role, "queue.call");
  if (!scope) throw new AccessError("FORBIDDEN");
  await ensureUpcomingSessions(db, actor.clinicId);
  const now = await databaseNow(db);
  const seesLeave = scope === "own_doctor" || scopeFor(actor.role, "session.cancel") !== null;
  const rows = await db.$queryRaw<(Omit<UpcomingSession, "leaveReason" | "leaveDeclined"> & { action: string | null; reason: string | null })[]>`
    SELECT s.id, u.name AS "doctorName", d.queue_letter AS letter, r.name AS room, s.slot::text AS slot,
           s.starts_at AS "startsAt", s.ends_at AS "endsAt", s.session_date::text AS "sessionDate", s.status::text AS status,
           s.booked_count AS "bookedCount", s.quota + s.extra_quota AS capacity, l.action, l.reason
    FROM practice_sessions s JOIN doctors d ON d.id = s.doctor_id JOIN users u ON u.id = d.user_id JOIN rooms r ON r.id = s.room_id
    LEFT JOIN LATERAL (
      SELECT a.action, a.reason FROM activity_logs a
      WHERE a.object_id = s.id AND a.object_type = 'practice_session'
        AND a.action IN ('schedule.request_leave', 'schedule.decline_leave')
      ORDER BY a.created_at DESC LIMIT 1) l ON ${seesLeave}::boolean
    WHERE s.clinic_id = ${actor.clinicId}::uuid
      AND (${scope === "own_doctor" ? actor.userId : null}::uuid IS NULL OR d.user_id = ${actor.userId}::uuid)
      AND s.ends_at > clock_timestamp()
      AND s.session_date <= (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date + 7
    ORDER BY s.starts_at, d.queue_letter`;
  return {
    now,
    sessions: rows.map(({ action, reason, ...row }) => {
      const undecided = row.status === "OPEN" || row.status === "REGISTRATION_CLOSED";
      return {
        ...row,
        leaveReason: undecided && action === "schedule.request_leave" ? reason : null,
        leaveDeclined: undecided && action === "schedule.decline_leave" ? reason : null,
      };
    }),
  };
}

export async function getTvCode(db: PrismaClient, actor: Actor): Promise<string> {
  if (!scopeFor(actor.role, "queue.call")) throw new AccessError("FORBIDDEN");
  const clinic = await db.clinic.findUniqueOrThrow({ where: { id: actor.clinicId }, select: { tvCode: true } });
  return clinic.tvCode;
}
