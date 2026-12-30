import type { Metadata } from "next";
import { LiveRefresh } from "@/components/live";
import { Board } from "@/components/queue/board";
import { CapacityRow } from "@/components/queue/capacity-row";
import { AskLeave } from "@/components/queue/leave";
import { Shell } from "@/components/shell";
import { Notice } from "@/components/ui/notice";
import { formatDay } from "@/lib/format";
import { requirePageRole } from "@/server/auth/page-guard";
import { getDb } from "@/server/db";
import { getBoard, getUpcoming } from "@/server/queries/board";

export const metadata: Metadata = { title: "Sesi saya" };

export default async function DoctorPage() {
  const actor = await requirePageRole("DOCTOR");
  const db = getDb();
  const [{ now, sessions }, upcoming] = await Promise.all([getBoard(db, actor), getUpcoming(db, actor)]);
  const today = sessions.filter((session) => session.isToday);
  const waiting = today.flatMap((session) => session.records).filter((record) => record.status === "WAITING");
  const present = waiting.filter((record) => record.isPresent).length;
  const later = upcoming.sessions.filter((session) => session.startsAt > now);
  return (
    <Shell actor={actor} current="/dokter">
      <h1 className="text-3xl font-extrabold tracking-tight">Sesi saya hari ini</h1>
      <LiveRefresh />
      {today.length > 0 && (
        <p className="mt-4 text-xl"><strong>{present}</strong> pasien hadir menunggu, <strong>{waiting.length - present}</strong> belum datang.</p>
      )}
      <div className="mt-5 max-w-3xl space-y-6">
        {today.length === 0 && <p className="text-lg text-soft">Anda tidak punya sesi praktik hari ini.</p>}
        {today.map((session) => <Board key={session.id} session={session} now={now} canManage={false} canCancel={false} />)}
      </div>
      {later.length > 0 && (
        <section aria-labelledby="berikutnya" className="mt-10 max-w-3xl">
          <h2 id="berikutnya" className="mb-3 text-xl font-extrabold">Sesi berikutnya</h2>
          <ul className="space-y-px">
            {later.map((session) => (
              <CapacityRow key={session.id} session={session} title={formatDay(session.startsAt)}>
                {session.leaveDeclined && <div className="mb-3"><Notice>Pengajuan libur ditolak: {session.leaveDeclined}</Notice></div>}
                {session.leaveReason ? (
                  <Notice>Pengajuan libur menunggu keputusan admin: {session.leaveReason}</Notice>
                ) : (
                  (session.status === "OPEN" || session.status === "REGISTRATION_CLOSED") && <AskLeave sessionId={session.id} />
                )}
              </CapacityRow>
            ))}
          </ul>
        </section>
      )}
    </Shell>
  );
}
