import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { deleteExpiredDemos } from "./demo";
import { closeForgottenSessions, ensureUpcomingSessions } from "./sessions";

/** Pekerjaan harian setelah pukul 00.00 WIB. Aman dijalankan berulang. */
export async function runDailyJobs(db: PrismaClient) {
  const deletedDemos = await deleteExpiredDemos(db);
  const closedSessions = await closeForgottenSessions(db);

  let createdSessions = 0;
  for (const clinic of await db.clinic.findMany({ where: { demoExpiresAt: null }, select: { id: true } })) {
    createdSessions += await ensureUpcomingSessions(db, clinic.id);
  }
  await db.$executeRaw`DELETE FROM auth_sessions WHERE expires_at < clock_timestamp()`;
  // Hitungan percobaan paling lama berlaku satu jam. Alamat IP tidak perlu disimpan lebih lama.
  await db.$executeRaw`DELETE FROM auth_rate_limits WHERE last_request < extract(epoch FROM clock_timestamp() - interval '1 day') * 1000`;

  // Selisih dicatat sebagai kesalahan, tidak diperbaiki diam-diam.
  const quotaMismatches = await db.$queryRaw<{ id: string }[]>`
    SELECT s.id FROM practice_sessions s
    WHERE s.booked_count <> (SELECT count(*) FROM queue_records q
                             WHERE q.practice_session_id = s.id AND q.status NOT IN ('CANCELLED', 'NO_SHOW'))`;
  if (quotaMismatches.length > 0) console.error("booked_count tidak cocok", quotaMismatches.map((row) => row.id));
  return { deletedDemos, closedSessions, createdSessions, quotaMismatches: quotaMismatches.length };
}
