import type { QueueStatus, SessionStatus } from "@/generated/prisma/enums";
import { MINUTE } from "./time";

/** Semua perpindahan yang diizinkan. Yang tidak ada di sini ditolak. */
export const QUEUE_TRANSITIONS: Record<QueueStatus, readonly QueueStatus[]> = {
  WAITING: ["CALLED", "NO_SHOW", "CANCELLED"],
  CALLED: ["WAITING", "IN_CONSULTATION", "NO_SHOW", "CANCELLED"],
  IN_CONSULTATION: ["COMPLETED"],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
};

export const SESSION_TRANSITIONS: Record<SessionStatus, readonly SessionStatus[]> = {
  OPEN: ["REGISTRATION_CLOSED", "CANCELLED"],
  REGISTRATION_CLOSED: ["COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

export const ACTIVE_STATUSES = ["WAITING", "CALLED", "IN_CONSULTATION"] as const satisfies QueueStatus[];
export const isActive = (status: QueueStatus) => (ACTIVE_STATUSES as readonly QueueStatus[]).includes(status);

/** A-001 */
export const formatNumber = (letter: string, number: number) => `${letter}-${String(number).padStart(3, "0")}`;

/** Hasil peninjauan saat sesi ditutup. null berarti konsultasinya ditunggu sampai selesai. */
export function reviewOutcome(record: { status: QueueStatus; isPresent: boolean }): "NO_SHOW" | "CANCELLED" | null {
  if (record.status === "CALLED") return "NO_SHOW";
  if (record.status === "WAITING") return record.isPresent ? "CANCELLED" : "NO_SHOW";
  return null;
}

export const NEAR_TURN_AHEAD = 3;
export const MIN_CONSULTS_FOR_AVERAGE = 5;

/** Perkiraan waktu tunggu dalam menit. */
export function estimateMinutes(input: {
  ahead: number;
  /** Rata-rata nyata dokter, atau null bila belum ada 5 konsultasi dalam 30 hari. */
  averageMinutes: number | null;
  defaultMinutes: number;
  startsAt: Date;
  now: Date;
}): number {
  const perPatient = Math.max(1, input.averageMinutes ?? input.defaultMinutes);
  const untilStart = Math.max(0, input.startsAt.getTime() - input.now.getTime()) / MINUTE;
  return Math.ceil(untilStart + input.ahead * perPatient);
}
