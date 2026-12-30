import type { ReactNode } from "react";
import { formatClock, formatMinutes, formatPercent, formatShortDay, SLOT_LABEL } from "@/lib/format";
import { paperFor } from "@/lib/paper";
import { byPeriod, granularityFor, summarize, type SessionTally } from "@/lib/rules/report";
import type { ReportFilter } from "@/lib/validation/report";
import { SESSION_STATUS } from "../queue/board";
import { Figures } from "./figures";
import { PeriodChart } from "./period-chart";

const RECENT = 14;
const PER = { day: "hari", week: "minggu", month: "bulan" } as const;

function CapacityBar({ ratio, used, capacity }: { ratio: number | null; used: number; capacity: number }) {
  return (
    <div className="min-w-32">
      <p className="flex justify-between gap-2"><strong>{formatPercent(ratio)}</strong><span className="text-soft">{used} dari {capacity}</span></p>
      <div aria-hidden className="mt-1 h-2 bg-line"><div className="h-full bg-ink" style={{ width: `${Math.min(1, ratio ?? 0) * 100}%` }} /></div>
    </div>
  );
}

type Group = { key: string; label: ReactNode; rows: SessionTally[] };

/** Di HP, setiap baris tabel menjadi satu daftar kecil supaya tidak perlu digeser ke samping. */
function BreakdownTable(props: { caption: string; first: string; groups: Group[] }) {
  return (
    <>
      <ul className="space-y-px md:hidden" aria-label={props.caption}>
        {props.groups.map(({ key, label, rows }) => {
          const total = summarize(rows);
          const facts = [
            ["Dilayani", total.completed], ["Tidak hadir", `${total.noShow} (${formatPercent(total.noShowRate)})`],
            ["Dibatalkan", total.cancelled], ["Rata-rata tunggu", formatMinutes(total.averageWait)],
          ] as const;
          return (
            <li key={key} className="bg-white px-4 py-4">
              <p className="font-semibold">{label}</p>
              <p className="mt-1 text-soft">{total.sessions} sesi, {total.numbers} nomor terbit</p>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
                {facts.map(([name, value]) => <div key={name}><dt className="text-sm text-soft">{name}</dt><dd className="font-semibold">{value}</dd></div>)}
                <div className="col-span-2"><dt className="text-sm text-soft">Kapasitas terpakai</dt><dd><CapacityBar ratio={total.capacityRate} used={total.used} capacity={total.capacity} /></dd></div>
              </dl>
            </li>
          );
        })}
      </ul>
      <WideTable {...props} />
    </>
  );
}

function WideTable({ caption, first, groups }: { caption: string; first: string; groups: Group[] }) {
  return (
    <div className="hidden overflow-x-auto bg-white md:block" tabIndex={0} role="region" aria-label={caption}>
      <table className="w-full min-w-[46rem] text-left">
        <caption className="sr-only">{caption}</caption>
        <thead className="border-b border-line text-sm text-soft">
          <tr>{[first, "Sesi", "Nomor terbit", "Dilayani", "Tidak hadir", "Dibatalkan", "Kapasitas terpakai", "Rata-rata tunggu"].map((title) => <th key={title} scope="col" className="px-4 py-2.5 font-semibold">{title}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">
          {groups.map(({ key, label, rows }) => {
            const total = summarize(rows);
            return (
              <tr key={key}>
                <th scope="row" className="px-4 py-3 font-semibold">{label}</th>
                <td className="px-4 py-3">{total.sessions}</td>
                <td className="px-4 py-3">{total.numbers}</td>
                <td className="px-4 py-3">{total.completed}</td>
                <td className="px-4 py-3">{total.noShow} <span className="text-soft">({formatPercent(total.noShowRate)})</span></td>
                <td className="px-4 py-3">{total.cancelled}</td>
                <td className="px-4 py-3"><CapacityBar ratio={total.capacityRate} used={total.used} capacity={total.capacity} /></td>
                <td className="px-4 py-3">{formatMinutes(total.averageWait)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const Heading = ({ children }: { children: ReactNode }) => <h2 className="mt-8 mb-2 text-xl font-extrabold">{children}</h2>;

/** Isi laporan, sama untuk admin dan ringkasan dokter. Semua angkanya dihitung dari rows. */
export function ReportView({ rows, filter, showDoctors }: { rows: SessionTally[]; filter: ReportFilter; showDoctors: boolean }) {
  if (rows.length === 0) {
    return <p className="mt-6 bg-white px-5 py-6 text-lg">Tidak ada sesi praktik pada pilihan ini. Coba perlebar tanggalnya.</p>;
  }
  const total = summarize(rows);
  const by = granularityFor(filter.from, filter.to);
  const slots = Map.groupBy(rows, (row) => row.slot);
  return (
    <>
      <div className="mt-6">
        <Figures
          items={[
            { label: "Nomor terbit", value: total.numbers, detail: `${total.online} online, ${total.walkIn} di loket` },
            { label: "Selesai dilayani", value: total.completed, detail: `${total.sessions} sesi, ${total.cancelledSessions} dibatalkan` },
            { label: "Tingkat tidak hadir", value: formatPercent(total.noShowRate), detail: `${total.noShow} dari ${total.completed + total.noShow} nomor` },
            { label: "Dibatalkan", value: total.cancelled, detail: `${total.cancelledByPatient} oleh pasien, ${total.cancelledByClinic} oleh klinik` },
            { label: "Kapasitas terpakai", value: formatPercent(total.capacityRate), detail: `${total.used} dari ${total.capacity} tempat` },
            { label: "Rata-rata tunggu", value: formatMinutes(total.averageWait), detail: `Konsultasi ${formatMinutes(total.averageConsult)}` },
          ]}
        />
      </div>

      <Heading>Hasil nomor per {PER[by]}</Heading>
      <PeriodChart periods={byPeriod(rows, filter.from, filter.to)} by={by} />

      {showDoctors && (
        <>
          <Heading>Per dokter</Heading>
          <BreakdownTable
            caption="Angka per dokter" first="Dokter"
            groups={[...Map.groupBy(rows, (row) => row.doctorId)].toSorted(([, a], [, b]) => a[0]!.letter.localeCompare(b[0]!.letter)).map(([key, items]) => ({
              key, rows: items,
              label: <><span aria-hidden className={`mr-3 inline-grid size-8 place-content-center font-extrabold ${paperFor(items[0]!.letter)}`}>{items[0]!.letter}</span>{items[0]!.doctorName}</>,
            }))}
          />
        </>
      )}

      <Heading>Per waktu praktik</Heading>
      <BreakdownTable
        caption="Angka per waktu praktik: pagi, siang, dan sore" first="Waktu"
        groups={(["MORNING", "AFTERNOON", "EVENING"] as const).flatMap((slot) => {
          const items = slots.get(slot);
          return items ? [{ key: slot, label: SLOT_LABEL[slot], rows: items }] : [];
        })}
      />

      <Heading>Daftar sesi</Heading>
      <BreakdownList rows={rows} showDoctors={showDoctors} />

      <details className="mt-8 max-w-3xl">
        <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold underline">Cara menghitung angka ini</summary>
        <ul className="mt-2 list-disc space-y-1.5 pl-5">
          <li>Tanggal mengikuti tanggal sesi praktik dalam WIB, bukan tanggal reservasi dibuat.</li>
          <li>Tingkat tidak hadir = tidak hadir dibagi jumlah selesai dilayani dan tidak hadir. Nomor yang dibatalkan tidak ikut.</li>
          <li>Catatan tidak hadir yang sudah dikoreksi admin tidak dihitung{total.corrected > 0 && `. Pada pilihan ini ada ${total.corrected}`}.</li>
          <li>Kapasitas terpakai hanya dari sesi yang sudah mulai dan tidak dibatalkan. Tempat yang kosong karena batal atau tidak hadir dihitung kosong.</li>
          <li>Waktu tunggu dihitung dari check-in sampai panggilan pertama. Nomor yang pernah dilewati tidak ikut.</li>
          {total.active > 0 && <li>{total.active} nomor masih berjalan, jadi belum masuk hasil mana pun.</li>}
        </ul>
      </details>
    </>
  );
}

function BreakdownList({ rows, showDoctors }: { rows: SessionTally[]; showDoctors: boolean }) {
  const latest = rows.toReversed().slice(0, RECENT);
  return (
    <>
      {rows.length > RECENT && <p className="mb-2 text-soft">{RECENT} sesi terakhir dari {rows.length}. Semuanya ada di berkas unduhan.</p>}
      <ul className="divide-y divide-line bg-white">
        {latest.map((row) => (
          <li key={row.sessionId} className="flex flex-wrap items-center gap-x-6 gap-y-1 px-4 py-3">
            <div className="min-w-56 flex-1">
              <p className="font-semibold">{formatShortDay(row.startsAt)}, {SLOT_LABEL[row.slot].toLowerCase()} {formatClock(row.startsAt)}</p>
              <p className="text-soft">{showDoctors && `${row.doctorName}, `}{row.room}. {SESSION_STATUS[row.status]}</p>
            </div>
            <p className="basis-full sm:basis-auto">
              <strong>{row.completed}</strong> dilayani, <strong>{row.noShow}</strong> tidak hadir, <strong>{row.cancelledByPatient + row.cancelledByClinic}</strong> batal, terisi <strong>{row.booked}</strong> dari {row.capacity}
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}
