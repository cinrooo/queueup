import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { formatNumber } from "@/lib/rules/queue";

export type TvRow = {
  letter: string;
  room: string;
  /** Yang sedang dipanggil atau sedang konsultasi. */
  current: { number: string; firstName: string; status: "CALLED" | "IN_CONSULTATION"; callKey: string } | null;
  next: string[];
};
export type TvData = { clinicName: string; rows: TvRow[]; waiting: number; /** Jam server, dalam milidetik. */ now: number };

const MAX_MISSES = 20;

/** Alamat yang terlalu sering mencoba kode salah ditahan satu menit, dihitung di database. */
async function recordMiss(db: PrismaClient, ip: string) {
  await db.$executeRaw`
    INSERT INTO auth_rate_limits (key, count, last_request)
    VALUES (${`layar:${ip}`}, 1, floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint)
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN auth_rate_limits.last_request < excluded.last_request - 60000 THEN 1 ELSE auth_rate_limits.count + 1 END,
      last_request = CASE WHEN auth_rate_limits.last_request < excluded.last_request - 60000
                          THEN excluded.last_request ELSE auth_rate_limits.last_request END`;
}

/** Kode yang salah dan demo yang kedaluwarsa tidak bisa dibedakan dari luar. */
export async function findTvClinic(db: PrismaClient, code: string, ip: string) {
  const [state] = await db.$queryRaw<{ blocked: boolean; id: string | null; name: string | null; now: Date }[]>`
    SELECT EXISTS (SELECT 1 FROM auth_rate_limits
                   WHERE key = ${`layar:${ip}`} AND count >= ${MAX_MISSES}
                     AND last_request >= extract(epoch FROM clock_timestamp()) * 1000 - 60000) AS blocked,
           c.id, c.name, clock_timestamp() AS now
    FROM (SELECT 1) one
    LEFT JOIN clinics c ON c.tv_code = ${code} AND coalesce(c.demo_expires_at > clock_timestamp(), true)`;
  if (state!.blocked) return "LIMITED";
  if (!state!.id) {
    await recordMiss(db, ip);
    return "NOT_FOUND";
  }
  return { id: state!.id, name: state!.name!, now: state!.now };
}

/** Data untuk layar TV publik. Hanya nomor, nama depan, ruangan, dan status. */
export async function getTvData(db: PrismaClient, code: string, ip: string): Promise<TvData | "NOT_FOUND" | "LIMITED"> {
  const clinic = await findTvClinic(db, code, ip);
  if (typeof clinic === "string") return clinic;

  const records = await db.$queryRaw<{
    sessionId: string; letter: string; room: string; id: string | null; number: number | null; status: string | null;
    isPresent: boolean | null; firstName: string | null; calls: string | null;
  }[]>`
    WITH running AS (
      -- Dokter yang punya dua sesi hari ini hanya tampil dengan sesi yang sedang berjalan.
      SELECT DISTINCT ON (s.doctor_id) s.id, d.queue_letter, r.name AS room
      FROM practice_sessions s JOIN doctors d ON d.id = s.doctor_id JOIN rooms r ON r.id = s.room_id
      WHERE s.clinic_id = ${clinic.id}::uuid AND s.status IN ('OPEN', 'REGISTRATION_CLOSED')
        AND (s.session_date = (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date
             OR (s.starts_at <= clock_timestamp() AND s.ends_at > clock_timestamp()))
      ORDER BY s.doctor_id,
               EXISTS (SELECT 1 FROM queue_records a WHERE a.practice_session_id = s.id AND a.status IN ('CALLED', 'IN_CONSULTATION')) DESC,
               (s.ends_at > clock_timestamp()) DESC, s.starts_at
    )
    SELECT running.id AS "sessionId", running.queue_letter AS letter, running.room, q.id, q.number, q.status::text AS status,
           q.is_present AS "isPresent",
           CASE WHEN q.status IN ('CALLED', 'IN_CONSULTATION') THEN split_part(trim(p.name), ' ', 1) END AS "firstName",
           concat(q.id, ':', q.skip_count, ':', q.call_count) AS calls
    FROM running
    LEFT JOIN queue_records q ON q.practice_session_id = running.id AND q.status IN ('WAITING', 'CALLED', 'IN_CONSULTATION')
    LEFT JOIN patient_profiles p ON p.id = q.patient_id
    ORDER BY running.queue_letter, q.number`;

  const rows = new Map<string, TvRow>();
  let waiting = 0;
  for (const record of records) {
    const row = rows.get(record.sessionId) ?? { letter: record.letter, room: record.room, current: null, next: [] };
    rows.set(record.sessionId, row);
    if (record.number === null) continue;
    const number = formatNumber(record.letter, record.number);
    if (record.status === "WAITING") {
      if (!record.isPresent) continue;
      waiting++;
      if (row.next.length < 4) row.next.push(number);
    } else if (record.status === "CALLED" || !row.current) {
      // Yang dipanggil lebih penting daripada yang sudah di dalam ruangan.
      row.current = {
        number,
        firstName: record.firstName ?? "",
        status: record.status as "CALLED" | "IN_CONSULTATION",
        callKey: record.calls!,
      };
    }
  }
  return { clinicName: clinic.name, rows: [...rows.values()], waiting, now: clinic.now.getTime() };
}
