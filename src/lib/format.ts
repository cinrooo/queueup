import type { SessionSlot } from "@/generated/prisma/enums";

const format = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", ...options });

const clock = format({ hour: "2-digit", minute: "2-digit", hour12: false });
const day = format({ weekday: "long", day: "numeric", month: "long" });
const shortDay = format({ day: "numeric", month: "short", year: "numeric" });

/** 08.00 */
export const formatClock = (date: Date) => clock.format(date);
/** Senin, 4 Januari */
export const formatDay = (date: Date) => day.format(date);
/** 4 Jan 2027 */
export const formatShortDay = (date: Date) => shortDay.format(date);
/** 08.00 sampai 11.00 WIB */
export const formatRange = (from: Date, to: Date) => `${formatClock(from)} sampai ${formatClock(to)} WIB`;

export const DAY_NAMES = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"] as const;

/** Menit sejak tengah malam menjadi 08.00. Untuk isian jam gunakan pemisah titik dua. */
export const formatMinute = (minute: number, separator = ".") =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}${separator}${String(minute % 60).padStart(2, "0")}`;

export const SLOT_LABEL: Record<SessionSlot, string> = { MORNING: "Pagi", AFTERNOON: "Siang", EVENING: "Sore" };

export function formatWait(minutes: number): string {
  if (minutes < 60) return `${minutes} menit`;
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return `${Math.round(hours / 24)} hari`;
  return minutes % 60 ? `${hours} jam ${minutes % 60} menit` : `${hours} jam`;
}

const PERCENT = new Intl.NumberFormat("id-ID", { style: "percent", maximumFractionDigits: 1 });
/** Bagian 0 sampai 1. Tanpa data ditulis strip, bukan nol. */
export const formatPercent = (ratio: number | null) => (ratio === null ? "-" : PERCENT.format(ratio));
export const formatMinutes = (minutes: number | null) => (minutes === null ? "-" : formatWait(Math.round(minutes)));

/** Tanggal kalender 2027-01-04, tanpa jam. */
export const parseDate = (date: string) => new Date(`${date}T00:00:00+07:00`);
