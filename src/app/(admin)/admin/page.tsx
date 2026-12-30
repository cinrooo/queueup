import type { Metadata } from "next";
import Link from "next/link";
import { LiveRefresh } from "@/components/live";
import { SESSION_STATUS } from "@/components/queue/board";
import { DecideLeave } from "@/components/queue/leave";
import { Figures } from "@/components/report/figures";
import { PeriodChart } from "@/components/report/period-chart";
import { Shell } from "@/components/shell";
import { buttonClass } from "@/components/ui/button";
import { formatDay, formatMinutes, formatPercent, formatRange } from "@/lib/format";
import { paperFor } from "@/lib/paper";
import { byPeriod, summarize } from "@/lib/rules/report";
import { shiftDate, wibDate } from "@/lib/rules/time";
import { requirePageRole } from "@/server/auth/page-guard";
import { getDb } from "@/server/db";
import { getBoard, getTvCode, getUpcoming } from "@/server/queries/board";
import { getSessionTallies } from "@/server/queries/report";
import { databaseNow } from "@/server/services/locks";
import { listSessionsNeedingReview } from "@/server/services/sessions";

export const metadata: Metadata = { title: "Pantauan" };

/** Pantauan hari ini dan tren 7 hari. Semua angkanya dari query yang sama dengan halaman Laporan. */
export default async function AdminPage() {
  const actor = await requirePageRole("ADMIN");
  const db = getDb();
  const today = wibDate(await databaseNow(db));
  const week = { from: shiftDate(today, -6), to: today, doctorId: null, slot: null };
  const [{ sessions }, upcoming, forgotten, tvCode, tallies] = await Promise.all([
    getBoard(db, actor), getUpcoming(db, actor), listSessionsNeedingReview(db, actor), getTvCode(db, actor), getSessionTallies(db, actor, week),
  ]);
  const now = summarize(tallies.filter((row) => row.date === today));
  const requests = upcoming.sessions.filter((session) => session.leaveReason !== null);
  return (
    <Shell actor={actor} current="/admin">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Pantauan hari ini</h1>
          <LiveRefresh />
        </div>
        <a href={`/layar/${tvCode}`} target="_blank" rel="noreferrer" className={buttonClass("quiet")}>Buka layar TV</a>
      </div>

      <div className="mt-5">
        <Figures
          items={[
            { label: "Nomor hari ini", value: now.numbers, detail: `${now.online} online, ${now.walkIn} di loket` },
            { label: "Selesai dilayani", value: now.completed },
            { label: "Masih berjalan", value: now.active, detail: "Menunggu, dipanggil, atau konsultasi" },
            { label: "Tidak hadir", value: now.noShow, detail: `Tingkat ${formatPercent(now.noShowRate)}` },
            { label: "Kapasitas terpakai", value: formatPercent(now.capacityRate), detail: `${now.used} dari ${now.capacity} tempat di sesi yang sudah mulai` },
            { label: "Rata-rata tunggu", value: formatMinutes(now.averageWait) },
          ]}
        />
      </div>

      {requests.length > 0 && (
        <section aria-labelledby="libur" className="mt-6">
          <h2 id="libur" className="mb-2 text-xl font-extrabold">Pengajuan libur</h2>
          <ul className="space-y-px">
            {requests.map((session) => (
              <li key={session.id} className="space-y-3 bg-white px-5 py-4">
                <p>
                  <strong>{session.doctorName}</strong>, {formatDay(session.startsAt)}, {formatRange(session.startsAt, session.endsAt)}
                  <span className="block text-soft">Alasan: {session.leaveReason}</span>
                </p>
                <DecideLeave sessionId={session.id} bookedCount={session.bookedCount} leaveReason={session.leaveReason!} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {forgotten.length > 0 && (
        <section aria-labelledby="tinjau" className="mt-6">
          <h2 id="tinjau" className="mb-2 text-xl font-extrabold">Perlu ditinjau</h2>
          <ul className="space-y-px">
            {forgotten.map((session) => (
              <li key={session.id} className="flex flex-wrap items-center justify-between gap-2 bg-white px-5 py-3">
                <span><strong>{session.doctorName}</strong>, {formatDay(session.startsAt)}. {session.activeCount} nomor belum diputuskan.</span>
                <Link href={`/loket/sesi/${session.id}`} className={buttonClass("quiet")}>Tinjau</Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="semua" className="mt-6">
        <h2 id="semua" className="mb-2 text-xl font-extrabold">Semua sesi</h2>
        {sessions.length === 0 ? <p className="text-soft">Tidak ada sesi praktik hari ini.</p> : (
          <div className="overflow-x-auto bg-white" tabIndex={0} role="region" aria-label="Semua sesi hari ini">
            <table className="w-full min-w-[44rem] text-left">
              <thead className="border-b border-line text-sm text-soft">
                <tr>{["Dokter", "Jam", "Status", "Terisi", "Menunggu", "Belum datang", "Selesai"].map((title) => <th key={title} scope="col" className="px-4 py-2.5 font-semibold">{title}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-line">
                {sessions.map((session) => {
                  const waiting = session.records.filter((record) => record.status === "WAITING");
                  const present = waiting.filter((record) => record.isPresent).length;
                  return (
                    <tr key={session.id}>
                      <th scope="row" className="px-4 py-3 font-semibold"><span aria-hidden className={`mr-3 inline-grid size-8 place-content-center font-extrabold ${paperFor(session.letter)}`}>{session.letter}</span>{session.doctorName}</th>
                      <td className="px-4 py-3">{formatRange(session.startsAt, session.endsAt)}</td>
                      <td className="px-4 py-3">{SESSION_STATUS[session.status]}</td>
                      <td className="px-4 py-3">{session.bookedCount} dari {session.capacity}</td>
                      <td className="px-4 py-3">{present}</td>
                      <td className="px-4 py-3">{waiting.length - present}</td>
                      <td className="px-4 py-3">{session.records.filter((record) => record.status === "COMPLETED").length}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-4 flex flex-wrap gap-3">
          <Link href="/loket" className={buttonClass()}>Kelola di loket</Link>
          <Link href="/jadwal" className={buttonClass("quiet")}>Jadwal dan kapasitas</Link>
        </div>
      </section>

      <section aria-labelledby="tren" className="mt-8">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 id="tren" className="text-xl font-extrabold">7 hari terakhir</h2>
          <Link href="/admin/laporan" className="inline-flex min-h-11 items-center font-semibold underline">Buka laporan lengkap</Link>
        </div>
        <PeriodChart periods={byPeriod(tallies, week.from, week.to)} by="day" />
      </section>
    </Shell>
  );
}
