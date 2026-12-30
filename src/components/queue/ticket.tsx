import type { ReactNode } from "react";
import { formatClock, formatDay, formatRange, formatWait } from "@/lib/format";
import { paperFor } from "@/lib/paper";
import type { ActiveTicket } from "@/server/queries/patient";
import { DoctorPhoto } from "../doctor-photo";

function headline(ticket: ActiveTicket): string {
  if (ticket.status === "CALLED") return `Silakan ke ${ticket.room} sekarang`;
  if (ticket.status === "IN_CONSULTATION") return "Sedang konsultasi";
  if (ticket.wasSkipped) return "Nomor Anda terlewat, tetapi masih berlaku";
  if (ticket.ahead === 0 && ticket.isPresent) return "Giliran berikutnya";
  return ticket.ahead === 0 ? "Belum ada yang menunggu di depan Anda" : `${ticket.ahead} orang di depan Anda`;
}

export function Ticket({ ticket, now, children }: { ticket: ActiveTicket; now: Date; children?: ReactNode }) {
  const waiting = ticket.status === "WAITING" && !ticket.wasSkipped;
  const started = ticket.startsAt <= now;
  return (
    <article className={`torn w-full max-w-md px-6 pt-9 pb-8 ${paperFor(ticket.letter)}`} aria-label={`Nomor ${ticket.number}`}>
      <div className="flex items-center gap-3">
        {ticket.doctorPhoto && <DoctorPhoto photo={ticket.doctorPhoto} letter={ticket.letter} />}
        <div>
          <p className="leading-tight font-semibold">{ticket.doctorName}</p>
          <p>{ticket.specialization}, {ticket.room}</p>
        </div>
      </div>
      <p className="mt-3 text-[clamp(4rem,20vw,6rem)] leading-none font-extrabold tracking-normal">{ticket.number}</p>
      <p className="mt-3 text-xl leading-snug font-extrabold" aria-live="polite">{headline(ticket)}</p>
      {ticket.wasSkipped && <p className="mt-1">Lapor ke resepsionis supaya nomor Anda masuk antrean lagi.</p>}
      {waiting && !ticket.isPresent && (
        <p className="mt-1">Check-in di loket saat tiba. Nomor yang belum check-in tidak akan dipanggil.</p>
      )}

      <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 border-t-2 border-dashed border-ink/40 pt-4">
        <div>
          <dt className="text-sm">Sekarang dilayani</dt>
          <dd className="text-lg font-extrabold">{ticket.currentNumber ?? (started ? "Belum ada" : "Belum mulai")}</dd>
        </div>
        {waiting && (
          <div>
            <dt className="text-sm">Perkiraan tunggu</dt>
            <dd className="text-lg font-extrabold">{formatWait(ticket.estimate)}</dd>
          </div>
        )}
        <div className="col-span-2">
          <dt className="text-sm">Jadwal</dt>
          <dd className="font-semibold">{formatDay(ticket.startsAt)}, {formatRange(ticket.startsAt, ticket.endsAt)}</dd>
        </div>
      </dl>
      {waiting && (
        <p className="mt-3 text-sm">
          Perkiraan bisa bertambah bila pasien yang tadi terlewat datang kembali. Diperbarui {formatClock(now)}.
        </p>
      )}
      {children}
    </article>
  );
}
