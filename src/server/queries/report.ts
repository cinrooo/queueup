import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import type { SessionTally } from "@/lib/rules/report";
import type { ReportFilter } from "@/lib/validation/report";
import { AccessError } from "@/server/auth/errors";
import { scopeFor, type Actor } from "@/server/policies/authorize";

/**
 * Satu baris per sesi. Semua angka laporan, grafik, dan unduhan berasal dari sini, jadi tidak
 * mungkin saling berbeda. Dokter hanya mendapat sesinya sendiri, apa pun filternya.
 *
 * Waktu tunggu = check-in sampai panggilan pertama. Nomor yang pernah dilewati tidak dihitung,
 * karena waktu check-in dan panggilannya diperbarui saat pasiennya kembali.
 */
export async function getSessionTallies(db: Pick<PrismaClient, "$queryRaw">, actor: Actor, filter: ReportFilter): Promise<SessionTally[]> {
  const scope = scopeFor(actor.role, "report.view");
  if (!scope) throw new AccessError("FORBIDDEN");
  return db.$queryRaw<SessionTally[]>`
    WITH chosen AS (
      SELECT s.*, u.name AS doctor_name, d.queue_letter, r.name AS room_name
      FROM practice_sessions s
      JOIN doctors d ON d.id = s.doctor_id JOIN users u ON u.id = d.user_id JOIN rooms r ON r.id = s.room_id
      WHERE s.clinic_id = ${actor.clinicId}::uuid
        AND s.session_date BETWEEN ${filter.from}::date AND ${filter.to}::date
        AND (${filter.doctorId}::uuid IS NULL OR s.doctor_id = ${filter.doctorId}::uuid)
        AND (${filter.slot}::session_slot IS NULL OR s.slot = ${filter.slot}::session_slot)
        AND (${scope === "own_doctor" ? actor.userId : null}::uuid IS NULL OR d.user_id = ${actor.userId}::uuid)
    ), tally AS (
      SELECT q.practice_session_id AS id, count(*)::int AS numbers,
             count(*) FILTER (WHERE a.source = 'ONLINE')::int AS online,
             count(*) FILTER (WHERE a.source = 'WALK_IN')::int AS walk_in,
             count(*) FILTER (WHERE q.status = 'COMPLETED')::int AS completed,
             count(*) FILTER (WHERE q.status = 'NO_SHOW' AND q.strike_voided_at IS NULL)::int AS no_show,
             count(*) FILTER (WHERE q.strike_voided_at IS NOT NULL)::int AS corrected,
             count(*) FILTER (WHERE q.status = 'CANCELLED' AND a.cancelled_by = 'PATIENT')::int AS by_patient,
             count(*) FILTER (WHERE q.status = 'CANCELLED' AND a.cancelled_by IS DISTINCT FROM 'PATIENT')::int AS by_clinic,
             count(*) FILTER (WHERE q.status IN ('WAITING', 'CALLED', 'IN_CONSULTATION'))::int AS active,
             (sum(extract(epoch FROM q.called_at - q.checked_in_at)) FILTER (WHERE q.skip_count = 0 AND q.called_at >= q.checked_in_at) / 60)::float8 AS wait_minutes,
             count(*) FILTER (WHERE q.skip_count = 0 AND q.called_at >= q.checked_in_at)::int AS wait_count,
             (sum(extract(epoch FROM q.finished_at - q.started_at)) FILTER (WHERE q.status = 'COMPLETED') / 60)::float8 AS consult_minutes,
             count(*) FILTER (WHERE q.status = 'COMPLETED')::int AS consult_count
      FROM queue_records q JOIN appointments a ON a.id = q.appointment_id
      WHERE q.practice_session_id IN (SELECT id FROM chosen)
      GROUP BY q.practice_session_id
    )
    SELECT c.id AS "sessionId", c.session_date::text AS date, c.slot::text AS slot, c.status::text AS status,
           c.starts_at AS "startsAt", c.ends_at AS "endsAt", c.doctor_id AS "doctorId", c.doctor_name AS "doctorName",
           c.queue_letter AS letter, c.room_name AS room, c.starts_at <= clock_timestamp() AS started,
           c.quota + c.extra_quota AS capacity, c.booked_count AS booked,
           coalesce(t.numbers, 0) AS numbers, coalesce(t.online, 0) AS online, coalesce(t.walk_in, 0) AS "walkIn",
           coalesce(t.completed, 0) AS completed, coalesce(t.no_show, 0) AS "noShow", coalesce(t.corrected, 0) AS corrected,
           coalesce(t.by_patient, 0) AS "cancelledByPatient", coalesce(t.by_clinic, 0) AS "cancelledByClinic",
           coalesce(t.active, 0) AS active, coalesce(t.wait_minutes, 0) AS "waitMinutes", coalesce(t.wait_count, 0) AS "waitCount",
           coalesce(t.consult_minutes, 0) AS "consultMinutes", coalesce(t.consult_count, 0) AS "consultCount"
    FROM chosen c LEFT JOIN tally t ON t.id = c.id
    ORDER BY c.starts_at, c.queue_letter`;
}
