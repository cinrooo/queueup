import { DAY, daysBetween } from "./time";

export const STRIKE_LIMIT = 3;
export const STRIKE_WINDOW_DAYS = 30;
export const BLOCK_DURATION = 14 * DAY;

/**
 * Apakah ketidakhadiran pada newDate membuat pasien punya 3 catatan dalam 30 hari.
 *
 * Yang dibandingkan adalah tanggal sesi, bukan tanggal penandaan. Karena sesi yang
 * terlupakan bisa ditandai belakangan, jendelanya diperiksa ke dua arah.
 */
export function reachesStrikeLimit(previousDates: readonly string[], newDate: string): boolean {
  const dates = [...previousDates, newDate].toSorted();
  for (let first = 0; first + STRIKE_LIMIT <= dates.length; first++) {
    const start = dates[first]!;
    const end = dates[first + STRIKE_LIMIT - 1]!;
    if (daysBetween(start, end) < STRIKE_WINDOW_DAYS && start <= newDate && newDate <= end) return true;
  }
  return false;
}

export const isBlocked = (blockedUntil: Date | null, now: Date) => blockedUntil !== null && blockedUntil > now;
