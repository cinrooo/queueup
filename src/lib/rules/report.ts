import type { SessionSlot, SessionStatus } from "@/generated/prisma/enums";
import { daysBetween, shiftDate } from "./time";

/** Hitungan mentah satu sesi, langsung dari database. */
export type SessionTally = {
  sessionId: string; date: string; slot: SessionSlot; status: SessionStatus; startsAt: Date; endsAt: Date;
  doctorId: string; doctorName: string; letter: string; room: string;
  /** Sesi yang dibatalkan atau belum mulai tidak ikut hitungan kapasitas. */
  started: boolean;
  capacity: number; booked: number;
  numbers: number; online: number; walkIn: number;
  completed: number; noShow: number; corrected: number;
  cancelledByPatient: number; cancelledByClinic: number; active: number;
  waitMinutes: number; waitCount: number; consultMinutes: number; consultCount: number;
};

const COUNTS = [
  "numbers", "online", "walkIn", "completed", "noShow", "corrected", "cancelledByPatient", "cancelledByClinic", "active",
] as const;
export type Summary = Record<(typeof COUNTS)[number], number> & {
  sessions: number; cancelledSessions: number; cancelled: number; capacity: number; used: number;
  /** Bagian 0 sampai 1. null berarti belum ada data untuk dihitung. */
  noShowRate: number | null; attendanceRate: number | null; capacityRate: number | null;
  averageWait: number | null; averageConsult: number | null;
};

const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : null);

/**
 * Rata-rata dan persentase selalu dihitung ulang dari jumlahnya, bukan dirata-rata lagi dari
 * persentase per sesi. Dengan begitu sesi kecil tidak berbobot sama dengan sesi besar.
 */
export function summarize(rows: readonly SessionTally[]): Summary {
  const sum = (key: { [K in keyof SessionTally]: SessionTally[K] extends number ? K : never }[keyof SessionTally], from = rows) =>
    from.reduce((total, row) => total + row[key], 0);
  const counts = Object.fromEntries(COUNTS.map((key) => [key, sum(key)])) as Record<(typeof COUNTS)[number], number>;
  const held = rows.filter((row) => row.started && row.status !== "CANCELLED");
  const capacity = sum("capacity", held);
  const used = sum("booked", held);
  const decided = counts.completed + counts.noShow;
  return {
    ...counts,
    sessions: rows.length,
    cancelledSessions: rows.filter((row) => row.status === "CANCELLED").length,
    cancelled: counts.cancelledByPatient + counts.cancelledByClinic,
    capacity,
    used,
    noShowRate: ratio(counts.noShow, decided),
    attendanceRate: ratio(counts.completed, decided),
    capacityRate: ratio(used, capacity),
    averageWait: ratio(sum("waitMinutes"), sum("waitCount")),
    averageConsult: ratio(sum("consultMinutes"), sum("consultCount")),
  };
}

export type Period = { key: string; from: string; to: string; summary: Summary };
export type Granularity = "day" | "week" | "month";


export function granularityFor(from: string, to: string): Granularity {
  const days = daysBetween(from, to) + 1;
  return days <= 31 ? "day" : days <= 120 ? "week" : "month";
}

function startOf(date: string, by: Granularity): string {
  if (by === "day") return date;
  if (by === "month") return `${date.slice(0, 7)}-01`;
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
  return shiftDate(date, 1 - weekday);
}

/** Semua periode dari awal sampai akhir, termasuk yang kosong, supaya jeda terlihat di grafik. */
export function byPeriod(rows: readonly SessionTally[], from: string, to: string): Period[] {
  const by = granularityFor(from, to);
  const groups = Map.groupBy(rows, (row) => startOf(row.date, by));
  const periods: Period[] = [];
  for (let key = startOf(from, by); key <= to; ) {
    const next = by === "day" ? shiftDate(key, 1) : by === "week" ? shiftDate(key, 7) : startOf(shiftDate(key, 31), "month");
    const last = shiftDate(next, -1);
    // Periode di tepi hanya mencakup tanggal yang diminta.
    periods.push({ key, from: key < from ? from : key, to: last > to ? to : last, summary: summarize(groups.get(key) ?? []) });
    key = next;
  }
  return periods;
}
