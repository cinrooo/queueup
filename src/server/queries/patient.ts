import "server-only";
import type { CancelledBy, NotificationKind, PrismaClient, QueueStatus, SessionSlot, SessionStatus } from "@/generated/prisma/client";
import { estimateMinutes, formatNumber, MIN_CONSULTS_FOR_AVERAGE } from "@/lib/rules/queue";
import { canPatientCancel, checkBookingTime } from "@/lib/rules/time";
import { AccessError } from "@/server/auth/errors";
import { authorize, type Actor } from "@/server/policies/authorize";
import { databaseNow } from "@/server/services/locks";
import { ensureUpcomingSessions } from "@/server/services/sessions";

/** Halaman pasien hanya untuk pemiliknya. Staf melihat pasien lewat papan loket. */
function authorizeOwn(actor: Actor) {
  const scope = authorize(actor, "patient.view", { clinicId: actor.clinicId, ownerUserId: actor.userId, doctorUserId: actor.userId });
  if (scope !== "own") throw new AccessError("FORBIDDEN");
}

export type ActiveTicket = {
  recordId: string;
  sessionId: string;
  letter: string;
  number: string;
  status: QueueStatus;
  isPresent: boolean;
  wasSkipped: boolean;
  callKey: string;
  doctorName: string;
  doctorPhoto: string | null;
  specialization: string;
  room: string;
  slot: SessionSlot;
  startsAt: Date;
  endsAt: Date;
  sessionStatus: SessionStatus;
  currentNumber: string | null;
  ahead: number;
  estimate: number;
  canCancel: boolean;
};

export async function getPatientHome(db: PrismaClient, actor: Actor) {
  authorizeOwn(actor);
  const now = await databaseNow(db);
  const profile = await db.patientProfile.findFirst({
    where: { userId: actor.userId, clinicId: actor.clinicId },
    select: { id: true, onlineBlockedUntil: true },
  });
  if (!profile) return { now, blockedUntil: null, tickets: [], notifications: [] };

  const rows = await db.$queryRaw<(Omit<ActiveTicket, "number" | "currentNumber" | "estimate" | "canCancel"> & {
    rawNumber: number; current: number | null; average: number | null; consultMinutes: number;
  })[]>`
    SELECT q.id AS "recordId", s.id AS "sessionId", d.queue_letter AS letter, q.number AS "rawNumber", q.status::text AS status,
           q.is_present AS "isPresent", (q.skip_count > 0 AND NOT q.is_present) AS "wasSkipped",
           concat(q.id, ':', q.skip_count, ':', q.call_count) AS "callKey",
           u.name AS "doctorName", u.image AS "doctorPhoto", sp.name AS specialization, r.name AS room, s.slot::text AS slot,
           s.starts_at AS "startsAt", s.ends_at AS "endsAt", s.status::text AS "sessionStatus",
           coalesce(
             (SELECT o.number FROM queue_records o WHERE o.practice_session_id = s.id AND o.status = 'CALLED'),
             (SELECT o.number FROM queue_records o WHERE o.practice_session_id = s.id AND o.status = 'IN_CONSULTATION')) AS current,
           (SELECT count(*)::int FROM queue_records o
            WHERE o.practice_session_id = s.id AND o.id <> q.id
              AND (o.status IN ('CALLED', 'IN_CONSULTATION')
                   OR (o.status = 'WAITING' AND o.is_present AND o.number < q.number))) AS ahead,
           d.consult_minutes AS "consultMinutes",
           (SELECT CASE WHEN count(*) >= ${MIN_CONSULTS_FOR_AVERAGE}
                        THEN (avg(extract(epoch FROM o.finished_at - o.started_at)) / 60)::float8 END
            FROM queue_records o JOIN practice_sessions os ON os.id = o.practice_session_id
            WHERE os.doctor_id = d.id AND o.status = 'COMPLETED'
              AND o.finished_at > clock_timestamp() - interval '30 days') AS average
    FROM queue_records q
    JOIN practice_sessions s ON s.id = q.practice_session_id
    JOIN doctors d ON d.id = s.doctor_id JOIN users u ON u.id = d.user_id
    JOIN specializations sp ON sp.id = d.specialization_id JOIN rooms r ON r.id = s.room_id
    WHERE q.patient_id = ${profile.id}::uuid AND q.status IN ('WAITING', 'CALLED', 'IN_CONSULTATION')
    ORDER BY s.starts_at`;

  const tickets: ActiveTicket[] = rows.map(({ rawNumber, current, average, consultMinutes, ...row }) => ({
    ...row,
    number: formatNumber(row.letter, rawNumber),
    currentNumber: current === null ? null : formatNumber(row.letter, current),
    estimate: estimateMinutes({ ahead: row.ahead, averageMinutes: average, defaultMinutes: consultMinutes, startsAt: row.startsAt, now }),
    canCancel: (row.status === "WAITING" || row.status === "CALLED") && canPatientCancel(row.startsAt, now),
  }));

  const notifications = await db.$queryRaw<{
    id: string; kind: NotificationKind; createdAt: Date; isNew: boolean; letter: string; rawNumber: number; doctorName: string; reason: string | null;
  }[]>`
    SELECT n.id, n.kind::text AS kind, n.created_at AS "createdAt", n.read_at IS NULL AS "isNew",
           d.queue_letter AS letter, q.number AS "rawNumber", u.name AS "doctorName", a.cancel_reason AS reason
    FROM notifications n JOIN queue_records q ON q.id = n.queue_record_id
    JOIN appointments a ON a.id = q.appointment_id
    JOIN practice_sessions s ON s.id = q.practice_session_id
    JOIN doctors d ON d.id = s.doctor_id JOIN users u ON u.id = d.user_id
    WHERE n.user_id = ${actor.userId}::uuid AND n.clinic_id = ${actor.clinicId}::uuid
    ORDER BY n.created_at DESC LIMIT 6`;

  const until = profile.onlineBlockedUntil;
  return {
    now,
    blockedUntil: until && until > now ? until : null,
    tickets,
    notifications: notifications.map(({ letter, rawNumber, ...item }) => ({ ...item, number: formatNumber(letter, rawNumber) })),
  };
}
export type PatientNotification = Awaited<ReturnType<typeof getPatientHome>>["notifications"][number];

export type SessionOption = {
  id: string;
  sessionDate: string;
  slot: SessionSlot;
  startsAt: Date;
  endsAt: Date;
  doctorId: string;
  doctorName: string;
  doctorPhoto: string | null;
  specialization: string;
  letter: string;
  room: string;
  seatsLeft: number;
  /** Nomor pasien ini bila sudah punya reservasi di sesi yang sama. */
  myNumber: string | null;
  /** Sesi lain milik pasien ini yang waktunya bertabrakan. */
  overlapsWith: string | null;
  problem: "SESSION_NOT_OPEN" | "SESSION_FULL" | "BOOKING_CLOSED" | "TOO_FAR" | null;
};

/** Sesi hari ini sampai 7 hari ke depan. Dengan sessionId, hanya sesi itu. */
export async function listSessions(db: PrismaClient, actor: Actor, sessionId: string | null = null) {
  authorize(actor, "doctor.view", { clinicId: actor.clinicId });
  if (sessionId === null) await ensureUpcomingSessions(db, actor.clinicId);
  const now = await databaseNow(db);
  const rows = await db.$queryRaw<(Omit<SessionOption, "problem" | "myNumber"> & { status: SessionStatus; mine: number | null })[]>`
    SELECT s.id, s.session_date::text AS "sessionDate", s.slot::text AS slot, s.starts_at AS "startsAt", s.ends_at AS "endsAt",
           s.status::text AS status, d.id AS "doctorId", u.name AS "doctorName", u.image AS "doctorPhoto", sp.name AS specialization,
           d.queue_letter AS letter, r.name AS room, s.quota + s.extra_quota - s.booked_count AS "seatsLeft",
           (SELECT q.number FROM queue_records q JOIN patient_profiles p ON p.id = q.patient_id
            WHERE q.practice_session_id = s.id AND p.user_id = ${actor.userId}::uuid
              AND q.status IN ('WAITING', 'CALLED', 'IN_CONSULTATION')) AS mine,
           (SELECT ou.name FROM queue_records q JOIN patient_profiles p ON p.id = q.patient_id
            JOIN practice_sessions o ON o.id = q.practice_session_id
            JOIN doctors od ON od.id = o.doctor_id JOIN users ou ON ou.id = od.user_id
            WHERE p.user_id = ${actor.userId}::uuid AND q.status IN ('WAITING', 'CALLED', 'IN_CONSULTATION')
              AND o.id <> s.id AND o.starts_at < s.ends_at AND o.ends_at > s.starts_at LIMIT 1) AS "overlapsWith"
    FROM practice_sessions s
    JOIN doctors d ON d.id = s.doctor_id JOIN users u ON u.id = d.user_id
    JOIN specializations sp ON sp.id = d.specialization_id JOIN rooms r ON r.id = s.room_id
    WHERE s.clinic_id = ${actor.clinicId}::uuid AND d.is_active
      AND (${sessionId}::uuid IS NULL OR s.id = ${sessionId}::uuid)
      AND s.starts_at > clock_timestamp()
      AND s.session_date <= (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date + 7
      AND s.status <> 'COMPLETED'
    ORDER BY s.starts_at, d.queue_letter`;
  const sessions: SessionOption[] = rows.map(({ status, mine, ...row }) => ({
    ...row,
    myNumber: mine === null ? null : formatNumber(row.letter, mine),
    problem:
      status !== "OPEN" ? "SESSION_NOT_OPEN" : (checkBookingTime(row.startsAt, now) ?? (row.seatsLeft <= 0 ? "SESSION_FULL" : null)),
  }));
  return { now, sessions };
}

export async function getBookingBlock(db: PrismaClient, actor: Actor): Promise<Date | null> {
  authorizeOwn(actor);
  const [row] = await db.$queryRaw<{ until: Date }[]>`
    SELECT online_blocked_until AS until FROM patient_profiles
    WHERE user_id = ${actor.userId}::uuid AND online_blocked_until > clock_timestamp()`;
  return row?.until ?? null;
}

export type HistoryItem = {
  recordId: string; number: string; status: QueueStatus; startsAt: Date; endsAt: Date; doctorName: string; specialization: string;
  walkIn: boolean; cancelledBy: CancelledBy | null; cancelReason: string | null; letter: string;
};

/** Reservasi yang sudah berakhir, terbaru lebih dulu. */
export async function getHistory(db: PrismaClient, actor: Actor): Promise<HistoryItem[]> {
  authorizeOwn(actor);
  const rows = await db.$queryRaw<(Omit<HistoryItem, "number"> & { rawNumber: number })[]>`
    SELECT q.id AS "recordId", d.queue_letter AS letter, q.number AS "rawNumber", q.status::text AS status,
           s.starts_at AS "startsAt", s.ends_at AS "endsAt", u.name AS "doctorName", sp.name AS specialization,
           a.source = 'WALK_IN' AS "walkIn", a.cancelled_by::text AS "cancelledBy", a.cancel_reason AS "cancelReason"
    FROM queue_records q JOIN appointments a ON a.id = q.appointment_id
    JOIN patient_profiles p ON p.id = q.patient_id
    JOIN practice_sessions s ON s.id = q.practice_session_id
    JOIN doctors d ON d.id = s.doctor_id JOIN users u ON u.id = d.user_id
    JOIN specializations sp ON sp.id = d.specialization_id
    WHERE p.user_id = ${actor.userId}::uuid AND q.clinic_id = ${actor.clinicId}::uuid
      AND q.status IN ('COMPLETED', 'CANCELLED', 'NO_SHOW')
    ORDER BY s.starts_at DESC, q.number DESC LIMIT 50`;
  return rows.map(({ rawNumber, ...row }) => ({ ...row, number: formatNumber(row.letter, rawNumber) }));
}

export async function markNotificationsRead(db: PrismaClient, actor: Actor) {
  authorizeOwn(actor);
  await db.$executeRaw`
    UPDATE notifications SET read_at = clock_timestamp()
    WHERE user_id = ${actor.userId}::uuid AND clinic_id = ${actor.clinicId}::uuid AND read_at IS NULL`;
}

/** Jam buka dan layanan yang diisi admin. */
export async function getClinicInfo(db: PrismaClient, actor: Actor) {
  authorize(actor, "doctor.view", { clinicId: actor.clinicId });
  const { clinicId } = actor;
  const [hours, services] = await Promise.all([
    db.clinicHour.findMany({ where: { clinicId }, select: { dayOfWeek: true, openMinute: true, closeMinute: true } }),
    db.clinicService.findMany({ where: { clinicId, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true, description: true } }),
  ]);
  return { hours, services };
}
