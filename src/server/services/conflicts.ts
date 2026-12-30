import "server-only";
import { RuleError, type RuleCode } from "./errors";

/** Constraint database yang artinya bisa dijelaskan kepada pengguna. */
const CONSTRAINTS: Record<string, RuleCode> = {
  users_email_key: "EMAIL_TAKEN",
  doctors_clinic_id_queue_letter_key: "LETTER_TAKEN",
  specializations_clinic_id_name_key: "NAME_TAKEN",
  rooms_clinic_id_name_key: "NAME_TAKEN",
  clinic_services_clinic_id_name_key: "NAME_TAKEN",
  doctor_schedules_doctor_id_day_of_week_slot_key: "SLOT_TAKEN",
  doctor_schedules_doctor_overlap: "SCHEDULE_CONFLICT",
  doctor_schedules_room_overlap: "SCHEDULE_CONFLICT",
  practice_sessions_doctor_overlap: "SCHEDULE_CONFLICT",
  practice_sessions_room_overlap: "SCHEDULE_CONFLICT",
  doctors_specialization_id_clinic_id_fkey: "IN_USE",
  doctor_schedules_room_id_clinic_id_fkey: "IN_USE",
  practice_sessions_room_id_clinic_id_fkey: "IN_USE",
};

/**
 * Mengubah penolakan constraint menjadi RuleError. Database tetap pengaman terakhir untuk
 * nama ganda dan jadwal bentrok, jadi dua admin yang menyimpan serentak pun aman.
 */
export async function explainConflicts<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const code = findConstraint(error);
    if (code) throw new RuleError(code);
    throw error;
  }
}

function findConstraint(error: unknown): RuleCode | null {
  if (!(error instanceof Error)) return null;
  const { meta, cause } = error as Error & { meta?: unknown };
  const text = [error.message, JSON.stringify(meta ?? ""), JSON.stringify(cause ?? ""), cause instanceof Error ? cause.message : ""].join(" ");
  const name = Object.keys(CONSTRAINTS).find((constraint) => text.includes(constraint));
  return name ? CONSTRAINTS[name]! : null;
}
