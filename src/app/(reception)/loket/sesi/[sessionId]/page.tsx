import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { LiveRefresh } from "@/components/live";
import { SESSION_STATUS } from "@/components/queue/board";
import { Shell } from "@/components/shell";
import { buttonClass } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { formatDay, formatRange } from "@/lib/format";
import { paperFor } from "@/lib/paper";
import { isActive } from "@/lib/rules/queue";
import { requirePageRole } from "@/server/auth/page-guard";
import { getDb } from "@/server/db";
import { getBoard } from "@/server/queries/board";
import { FinishSession, ReviewRow } from "./review";

export const metadata: Metadata = { title: "Tinjau sesi" };

export default async function ReviewPage({ params }: PageProps<"/loket/sesi/[sessionId]">) {
  const actor = await requirePageRole("RECEPTIONIST", "ADMIN");
  const { sessionId } = await params;
  if (!z.uuid().safeParse(sessionId).success) notFound();
  const { sessions: [session] } = await getBoard(getDb(), actor, sessionId);
  if (!session) notFound();
  const active = session.records.filter((record) => isActive(record.status));
  const count = (status: string) => session.records.filter((record) => record.status === status).length;

  return (
    <Shell actor={actor} current="/loket">
      <div className="max-w-3xl">
        <Link href="/loket" className="font-semibold underline">Kembali ke loket</Link>
        <h1 className="mt-3 text-3xl font-extrabold tracking-tight">Tinjau sesi</h1>
        <LiveRefresh sessionIds={[session.id]} />
        <div className="mt-5 bg-white">
          <div className={`px-5 py-4 ${paperFor(session.letter)}`}>
            <p className="text-xl font-extrabold">{session.doctorName}</p>
            <p>{formatDay(session.startsAt)}, {formatRange(session.startsAt, session.endsAt)}</p>
            <p className="mt-1">{SESSION_STATUS[session.status]}. Selesai {count("COMPLETED")}, dibatalkan {count("CANCELLED")}, tidak hadir {count("NO_SHOW")}.</p>
          </div>
          {active.length > 0 && session.status === "REGISTRATION_CLOSED" && (
            <ul className="divide-y divide-line">{active.map((record) => <ReviewRow key={`${record.id}-${record.status}-${record.isPresent}`} record={record} />)}</ul>
          )}
        </div>
        <div className="mt-6">
          {session.status === "REGISTRATION_CLOSED" && <FinishSession sessionId={session.id} remaining={active.length} />}
          {session.status === "OPEN" && (
            <Notice>Pendaftaran sesi ini masih buka. Tutup dulu dari loket sebelum meninjaunya. <Link href="/loket" className={buttonClass("quiet", "mt-3")}>Ke loket</Link></Notice>
          )}
          {session.status === "COMPLETED" && <Notice tone="good">Sesi ini sudah selesai. Tidak ada yang perlu ditinjau.</Notice>}
          {session.status === "CANCELLED" && <Notice>Sesi ini sudah dibatalkan.</Notice>}
        </div>
      </div>
    </Shell>
  );
}
