import { formatPercent, formatShortDay, parseDate } from "@/lib/format";
import type { Granularity, Period, Summary } from "@/lib/rules/report";

// Tiga warna ini sudah diperiksa tetap bisa dibedakan oleh mata buta warna, dalam urutan ini.
const SERIES = [
  { key: "completed", label: "Selesai dilayani", color: "#2a5fb0" },
  { key: "cancelled", label: "Dibatalkan", color: "#b97a12" },
  { key: "noShow", label: "Tidak hadir", color: "#b3364a" },
] as const satisfies readonly { key: keyof Summary; label: string; color: string }[];

const monthName = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", month: "short", year: "numeric" });
const dayName = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short" });

const shortLabel = (period: Period, by: Granularity) => (by === "month" ? monthName : dayName).format(parseDate(period.from));
const longLabel = (period: Period) =>
  period.from === period.to ? formatShortDay(parseDate(period.from)) : `${formatShortDay(parseDate(period.from))} sampai ${formatShortDay(parseDate(period.to))}`;

/** Batas atas sumbu yang mudah dibaca: 1, 2, atau 5 kali kelipatan sepuluh, dan selalu genap dibagi dua. */
function niceTop(value: number): number {
  if (value <= 2) return 2;
  const unit = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 4, 6, 8, 10].map((step) => step * unit).find((top) => top >= value && top % 2 === 0) ?? 10 * unit;
}

/** Hasil akhir nomor per hari, minggu, atau bulan. Tabelnya selalu tersedia untuk pembaca layar. */
export function PeriodChart({ periods, by }: { periods: Period[]; by: Granularity }) {
  const total = (period: Period) => SERIES.reduce((sum, series) => sum + period.summary[series.key], 0);
  const top = niceTop(Math.max(...periods.map(total)));
  const every = Math.ceil(periods.length / 8);
  return (
    <figure className="bg-white px-4 py-4 sm:px-5">
      <figcaption>
        <ul className="flex flex-wrap gap-x-5 gap-y-1">
          {SERIES.map((series) => (
            <li key={series.key} className="flex items-center gap-2">
              <span aria-hidden className="size-3 rounded-sm" style={{ background: series.color }} />{series.label}
            </li>
          ))}
        </ul>
      </figcaption>
      <div aria-hidden className="mt-5 grid grid-cols-[auto_1fr] gap-x-2">
        <div className="relative h-48 w-7 text-right text-sm text-soft">
          {[1, 0.5, 0].map((at) => <span key={at} className="absolute right-0 -translate-y-1/2" style={{ top: `${(1 - at) * 100}%` }}>{top * at}</span>)}
        </div>
        <div className="relative h-48 border-b border-ink/40">
          {[0, 50].map((at) => <div key={at} className="absolute inset-x-0 border-t border-line" style={{ top: `${at}%` }} />)}
          <div className="absolute inset-0 flex items-end">
            {periods.map((period, index) => (
              <div key={period.key} className="group relative flex h-full flex-1 items-end justify-center px-px hover:bg-ground">
                <div className="flex w-full max-w-8 flex-col-reverse gap-0.5" style={{ height: `${(total(period) / top) * 100}%` }}>
                  {SERIES.filter((series) => period.summary[series.key] > 0).map((series) => (
                    <div key={series.key} className="min-h-0.5 last:rounded-t" style={{ flex: period.summary[series.key], background: series.color }} />
                  ))}
                </div>
                <div className={`pointer-events-none absolute top-0 z-10 hidden w-max max-w-56 border border-ink bg-white px-3 py-2 text-sm group-hover:block ${index < periods.length / 2 ? "left-full" : "right-full"}`}>
                  <p className="font-semibold">{longLabel(period)}</p>
                  {SERIES.map((series) => <p key={series.key} className="flex justify-between gap-4"><span>{series.label}</span><strong>{period.summary[series.key]}</strong></p>)}
                </div>
              </div>
            ))}
          </div>
        </div>
        <span />
        <div className="flex pt-1 text-sm text-soft">
          {periods.map((period, index) => (
            <span key={period.key} className="relative h-5 flex-1">
              {index % every === 0 && <span className={`absolute left-1/2 -translate-x-1/2 whitespace-nowrap ${index % (every * 2) === 0 ? "" : "hidden sm:inline"}`}>{shortLabel(period, by)}</span>}
            </span>
          ))}
        </div>
      </div>
      <details className="mt-4">
        <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold underline">Lihat sebagai tabel</summary>
        <div className="mt-2 max-h-96 overflow-auto" tabIndex={0} role="region" aria-label="Tabel angka per periode">
          <table className="w-full min-w-[34rem] text-left">
            <thead className="border-b border-line text-sm text-soft">
              <tr>{["Periode", "Nomor terbit", ...SERIES.map((series) => series.label), "Tingkat tidak hadir"].map((title) => <th key={title} scope="col" className="py-2 pr-4 font-semibold">{title}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-line">
              {periods.map((period) => (
                <tr key={period.key}>
                  <th scope="row" className="py-2 pr-4 font-semibold">{longLabel(period)}</th>
                  <td className="py-2 pr-4">{period.summary.numbers}</td>
                  {SERIES.map((series) => <td key={series.key} className="py-2 pr-4">{period.summary[series.key]}</td>)}
                  <td className="py-2 pr-4">{formatPercent(period.summary.noShowRate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
