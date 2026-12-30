/**
 * Aturan waktu. "now" selalu diberikan dari luar dan berasal dari jam database;
 * tidak satu pun fungsi di sini membaca jam sendiri.
 */
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const ONLINE_BOOKING_CUTOFF = 1 * HOUR;
export const PATIENT_CANCEL_CUTOFF = 2 * HOUR;
export const BOOKING_WINDOW_DAYS = 7;
export const CALL_GRACE = 2 * MINUTE;

const WIB_OFFSET = 7 * HOUR; // WIB tidak mengenal waktu musim panas.

/** Tanggal WIB dalam bentuk 2027-01-04. */
export const wibDate = (instant: Date) => new Date(instant.getTime() + WIB_OFFSET).toISOString().slice(0, 10);

/** Selisih hari kalender antara dua tanggal berbentuk 2027-01-04. */
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/** Menggeser tanggal kalender berbentuk 2027-01-04. */
export const shiftDate = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

export type BookingTimeProblem = "BOOKING_CLOSED" | "TOO_FAR";

/** Paling lambat 1 jam sebelum sesi, dan paling jauh 7 hari ke depan. */
export function checkBookingTime(startsAt: Date, now: Date): BookingTimeProblem | null {
  if (startsAt.getTime() - now.getTime() < ONLINE_BOOKING_CUTOFF) return "BOOKING_CLOSED";
  if (daysBetween(wibDate(now), wibDate(startsAt)) > BOOKING_WINDOW_DAYS) return "TOO_FAR";
  return null;
}

export const canPatientCancel = (startsAt: Date, now: Date) =>
  startsAt.getTime() - now.getTime() >= PATIENT_CANCEL_CUTOFF;

/** Panggil ulang dan lewati baru boleh 2 menit setelah panggilan pertama. */
export const isCallGraceOver = (calledAt: Date, now: Date) => now.getTime() - calledAt.getTime() >= CALL_GRACE;
