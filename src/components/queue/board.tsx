import type { SessionStatus } from "@/generated/prisma/enums";
import { isActive } from "@/lib/rules/queue";
import { formatDay, formatRange, SLOT_LABEL } from "@/lib/format";
import { paperFor } from "@/lib/paper";
import type { BoardRecord, BoardSession } from "@/server/queries/board";
import { CallNext } from "./call-next";
import { CalledActions, FinishButton } from "./called-panel";
import { ClosedList } from "./closed-list";
import { SessionTools } from "./session-tools";
import { WaitingRow } from "./waiting-row";

export const SESSION_STATUS: Record<SessionStatus, string> = {
  OPEN: "Buka", REGISTRATION_CLOSED: "Pendaftaran ditutup", COMPLETED: "Selesai", CANCELLED: "Dibatalkan",
};

const GROUPS: { title: string; has: (record: BoardRecord) => boolean }[] = [
  { title: "Hadir", has: (record) => record.isPresent },
  { title: "Dilewati, tunggu melapor", has: (record) => !record.isPresent && record.wasSkipped },
  { title: "Belum datang", has: (record) => !record.isPresent && !record.wasSkipped },
];

/** Satu sesi praktik. canManage membuka tindakan yang hanya milik resepsionis dan admin. */
export function Board({ session, now, canManage, canCancel }: {
  session: BoardSession; now: Date; canManage: boolean; canCancel: boolean;
}) {
  const called = session.records.find((record) => record.status === "CALLED");
  const consulting = session.records.find((record) => record.status === "IN_CONSULTATION");
  const waiting = session.records.filter((record) => record.status === "WAITING");
  const active = session.records.filter((record) => isActive(record.status));
  const running = session.status === "OPEN" || session.status === "REGISTRATION_CLOSED";
  const nextNumber = waiting.find((record) => record.isPresent)?.number;
  const waitSeconds = called?.graceEndsAt ? Math.max(0, Math.ceil((called.graceEndsAt.getTime() - now.getTime()) / 1000)) : 0;
  const lateMinutes = Math.max(0, Math.floor((now.getTime() - session.startsAt.getTime()) / 60_000));

  return (
    <section aria-labelledby={`sesi-${session.id}`} className="bg-white">
      <div className={`flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-4 ${paperFor(session.letter)}`}>
        <span aria-hidden className="text-4xl font-extrabold">{session.letter}</span>
        <div className="flex-1">
          <h2 id={`sesi-${session.id}`} className="text-xl leading-tight font-extrabold">{session.doctorName}</h2>
          <p>{session.room}. {!session.isToday && `${formatDay(session.startsAt)}. `}{SLOT_LABEL[session.slot]}, {formatRange(session.startsAt, session.endsAt)}</p>
        </div>
        <p className="text-right"><strong>{session.bookedCount}</strong> dari {session.capacity} tempat<br />{SESSION_STATUS[session.status]}</p>
      </div>

      {(running || consulting) && (
        <div className="space-y-4 border-b border-line px-5 py-4">
          {consulting && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p><span className="text-3xl font-extrabold">{consulting.number}</span> <span className="ml-2">{consulting.patientName}, sedang konsultasi</span></p>
              <FinishButton recordId={consulting.id} />
            </div>
          )}
          {running && (called ? (
            <div>
              <p className="mb-3"><span className="text-3xl font-extrabold">{called.number}</span> <span className="ml-2">{called.patientName}, {called.recalled ? "dipanggil ulang" : "dipanggil"}</span></p>
              <CalledActions key={`${called.id}-${called.recalled}`} record={called} waitSeconds={waitSeconds} canMarkNoShow={canManage} roomBusy={Boolean(consulting)} />
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p>{nextNumber ? <>Berikutnya <strong>{nextNumber}</strong></> : "Belum ada pasien hadir yang menunggu."}</p>
              <CallNext sessionId={session.id} disabled={!nextNumber} />
            </div>
          ))}
        </div>
      )}

      {waiting.length === 0 && running && <p className="px-5 py-4 text-soft">Tidak ada nomor yang menunggu.</p>}
      {GROUPS.map(({ title, has }) => {
        const records = waiting.filter(has);
        return records.length > 0 && (
          <div key={title}>
            <h3 className="bg-ground/60 px-5 py-1.5 text-sm font-semibold text-soft">{title} ({records.length})</h3>
            <ul className="divide-y divide-line" aria-label={title}>
              {records.map((record) => (
                <WaitingRow key={record.id} record={record} canManage={canManage && running} isToday={session.isToday} lateMinutes={lateMinutes} />
              ))}
            </ul>
          </div>
        );
      })}
      <ClosedList
        sessionId={session.id}
        records={session.records.filter((record) => !isActive(record.status))}
        canReissue={canManage && session.status === "OPEN"}
        activePatientIds={active.map((record) => record.patientId)}
      />
      {canManage && running && (
        <div className="border-t border-line px-5 py-4">
          <SessionTools session={session} canCancel={canCancel} canClose={session.isToday} />
        </div>
      )}
    </section>
  );
}
