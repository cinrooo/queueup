export type AccessErrorCode = "UNAUTHENTICATED" | "ACCOUNT_INACTIVE" | "DEMO_EXPIRED" | "FORBIDDEN";

/** Permintaan ditolak karena login atau izin, bukan karena aturan bisnis. */
export class AccessError extends Error {
  override readonly name = "AccessError";

  constructor(readonly code: AccessErrorCode) {
    super(code);
  }
}
