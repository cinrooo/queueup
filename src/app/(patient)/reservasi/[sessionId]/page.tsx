import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { DoctorPhoto } from "@/components/doctor-photo";
import { Shell } from "@/components/shell";
import { Notice } from "@/components/ui/notice";
import { formatClock, formatDay, formatRange, SLOT_LABEL } from "@/lib/format";
import { ruleMessage } from "@/lib/messages";
import { paperFor } from "@/lib/paper";
import { canPatientCancel, PATIENT_CANCEL_CUTOFF } from "@/lib/rules/time";
import { requirePageRole } from "@/server/auth/page-guard";
import { getDb } from "@/server/db";
import { getBookingBlock, listSessions } from "@/server/queries/patient";
import { ConfirmBooking } from "./confirm";

export const metadata: Metadata = { title: "Konfirmasi reservasi" };

export default async function ConfirmPage({ params }: PageProps<"/reservasi/[sessionId]">) {
  const actor = await requirePageRole("PATIENT");
  const { sessionId } = await params;
  if (!z.uuid().safeParse(sessionId).success) notFound();
  const db = getDb();
  const [{ now, sessions }, blockedUntil] = await Promise.all([listSessions(db, actor, sessionId), getBookingBlock(db, actor)]);
  const session = sessions[0];
  if (!session) notFound();
  if (session.myNumber) redirect("/dashboard");

  const cancelBy = new Date(session.startsAt.getTime() - PATIENT_CANCEL_CUTOFF);
  const problem = blockedUntil
    ? ruleMessage("PATIENT_BLOCKED", { until: blockedUntil })
    : session.problem && ruleMessage(session.problem);

  return (
    <Shell actor={actor} current="/reservasi">
      <div className="max-w-xl">
        <h1 className="text-3xl font-extrabold tracking-tight">Periksa, lalu ambil nomor</h1>
        <div className="mt-5 bg-white">
          <div className={`flex items-center gap-4 px-5 py-4 ${paperFor(session.letter)}`}>
            <DoctorPhoto photo={session.doctorPhoto} letter={session.letter} size="large" />
            <div>
              <p className="text-xl leading-tight font-extrabold">{session.doctorName}</p>
              <p>{session.specialization}, {session.room}</p>
            </div>
          </div>
          <div className="px-5 py-4">
            <p className="text-lg font-semibold">{formatDay(session.startsAt)}, {SLOT_LABEL[session.slot].toLowerCase()}</p>
            <p className="text-soft">{formatRange(session.startsAt, session.endsAt)}. Sisa {Math.max(0, session.seatsLeft)} tempat.</p>
          </div>
        </div>
        <h2 className="mt-6 text-lg font-extrabold">Yang perlu Anda tahu</h2>
        <ul className="mt-2 list-disc space-y-1.5 pl-5">
          <li>
            {canPatientCancel(session.startsAt, now)
              ? `Anda bisa membatalkan sendiri sampai ${formatDay(cancelBy)} pukul ${formatClock(cancelBy)} WIB.`
              : "Sesi ini kurang dari 2 jam lagi, jadi pembatalan hanya bisa lewat resepsionis."}
          </li>
          <li>Check-in di loket saat tiba. Nomor yang belum check-in tidak dipanggil.</li>
          <li>Tiga kali tidak hadir dalam 30 hari menutup reservasi online selama 14 hari.</li>
        </ul>
        {session.overlapsWith && (
          <div className="mt-5">
            <Notice>Anda juga punya nomor di {session.overlapsWith} pada jam yang sama. Pastikan Anda sempat mendatangi keduanya.</Notice>
          </div>
        )}
        {problem ? <div className="mt-6"><Notice tone="problem">{problem}</Notice></div> : <ConfirmBooking sessionId={session.id} />}
      </div>
    </Shell>
  );
}
