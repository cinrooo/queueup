import type { Metadata } from "next";
import Link from "next/link";
import { LiveRefresh } from "@/components/live";
import { Board } from "@/components/queue/board";
import { WalkIn } from "@/components/queue/walk-in";
import { Shell } from "@/components/shell";
import { buttonClass } from "@/components/ui/button";
import { formatDay, SLOT_LABEL } from "@/lib/format";
import { requirePageRole } from "@/server/auth/page-guard";
import { getDb } from "@/server/db";
import { getBoard, getTvCode } from "@/server/queries/board";
import { listSessionsNeedingReview } from "@/server/services/sessions";

export const metadata: Metadata = { title: "Loket" };

export default async function ReceptionPage() {
  const actor = await requirePageRole("RECEPTIONIST", "ADMIN");
  const db = getDb();
  const [{ now, sessions }, tvCode, forgotten] = await Promise.all([
    getBoard(db, actor), getTvCode(db, actor), listSessionsNeedingReview(db, actor),
  ]);
  const open = sessions.filter((session) => session.status === "OPEN" && session.isToday);
  const records = sessions.filter((session) => session.isToday).flatMap((session) => session.records);
  const waiting = records.filter((record) => record.status === "WAITING");
  const summary = [
    { label: "Hadir, menunggu", value: waiting.filter((record) => record.isPresent).length },
    { label: "Belum datang", value: waiting.filter((record) => !record.isPresent).length },
    { label: "Dilayani", value: records.filter((record) => record.status === "CALLED" || record.status === "IN_CONSULTATION").length },
    { label: "Selesai", value: records.filter((record) => record.status === "COMPLETED").length },
  ];
  return (
    <Shell actor={actor} current="/loket">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Antrean hari ini</h1>
          <LiveRefresh />
        </div>
        <a href={`/layar/${tvCode}`} target="_blank" rel="noreferrer" className={buttonClass("quiet")}>Buka layar TV</a>
      </div>
      <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 border-y border-line py-3 sm:flex sm:gap-12">
        {summary.map(({ label, value }) => (
          <div key={label} className="flex items-baseline gap-2 sm:block">
            <dd className="text-2xl font-extrabold">{value}</dd>
            <dt className="text-sm text-soft">{label}</dt>
          </div>
        ))}
      </dl>
      {forgotten.length > 0 && (
        <section aria-labelledby="perlu-ditinjau" className="mt-6 border-l-4 border-danger bg-white px-5 py-4">
          <h2 id="perlu-ditinjau" className="text-lg font-extrabold">Perlu ditinjau</h2>
          <p className="text-soft">Sesi ini belum diselesaikan pada harinya. Status pasiennya belum diubah.</p>
          <ul className="mt-2 divide-y divide-line">
            {forgotten.map((session) => (
              <li key={session.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span><strong>{session.doctorName}</strong>, {formatDay(session.startsAt)}. {session.activeCount} nomor belum diputuskan.</span>
                <Link href={`/loket/sesi/${session.id}`} className={buttonClass("quiet")} aria-label={`Tinjau sesi ${session.doctorName}, ${formatDay(session.startsAt)}`}>Tinjau</Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-6">
          {sessions.length === 0 && <p className="text-lg text-soft">Tidak ada sesi praktik hari ini.</p>}
          {sessions.map((session) => <Board key={session.id} session={session} now={now} canManage canCancel={actor.role === "ADMIN"} />)}
        </div>
        <section aria-labelledby="walk-in" className="bg-white px-5 py-5 lg:sticky lg:top-6">
          <h2 id="walk-in" className="mb-4 text-xl font-extrabold">Daftarkan pasien</h2>
          <WalkIn sessions={open.map((session) => ({ id: session.id, label: `${session.letter}, ${session.doctorName}, ${SLOT_LABEL[session.slot].toLowerCase()}` }))} />
        </section>
      </div>
    </Shell>
  );
}
