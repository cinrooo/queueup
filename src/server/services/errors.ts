export type RuleCode =
  | "NOT_FOUND"
  | "STATUS_CHANGED"
  | "SESSION_NOT_OPEN"
  | "SESSION_NOT_ACTIVE"
  | "SESSION_FULL"
  | "BOOKING_CLOSED"
  | "TOO_FAR"
  | "PATIENT_BLOCKED"
  | "CANCEL_TOO_LATE"
  | "ALREADY_QUEUED"
  | "NOT_SESSION_DAY"
  | "ALREADY_PRESENT"
  | "SOMEONE_CALLED"
  | "SOMEONE_IN_CONSULTATION"
  | "EARLIER_SESSION_BUSY"
  | "NO_ONE_WAITING"
  | "TOO_EARLY"
  | "ALREADY_RECALLED"
  | "ALREADY_SKIPPED"
  | "RECALL_FIRST"
  | "STILL_ACTIVE"
  | "SESSION_STARTED"
  | "LEAVE_PENDING"
  | "QUOTA_TOO_LOW"
  | "NAME_TAKEN"
  | "IN_USE"
  | "LETTER_TAKEN"
  | "LETTER_IN_USE"
  | "SCHEDULE_CONFLICT"
  | "SLOT_TAKEN"
  | "DOCTOR_BUSY"
  | "PATIENT_HAS_NUMBERS"
  | "LAST_ADMIN"
  | "WRONG_ACCOUNT_TYPE"
  | "DEMO_LOCKED"
  | "EMAIL_TAKEN"
  | "NO_CLINIC"
  | "RATE_LIMITED"
  | "DEMO_FULL";

/** Permintaan sah, tetapi ditolak oleh aturan bisnis. Transaksinya selalu dibatalkan. */
export class RuleError extends Error {
  override readonly name = "RuleError";

  constructor(
    readonly code: RuleCode,
    readonly details: { until?: Date; number?: string; minimum?: number } = {},
  ) {
    super(code);
  }
}
