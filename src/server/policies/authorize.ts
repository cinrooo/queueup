import type { UserRole } from "@/generated/prisma/enums";
import { AccessError } from "@/server/auth/errors";
import { PERMISSIONS, type Action, type Scope } from "./permissions";

export type Actor = {
  readonly userId: string;
  readonly clinicId: string;
  readonly role: UserRole;
  readonly name: string;
};

/**
 * Data yang akan disentuh. Semua isinya harus dibaca dari database, tidak pernah
 * dari kiriman browser.
 */
export type Resource = {
  clinicId: string;
  /** Akun pasien pemilik data. Kosong untuk pasien walk-in tanpa akun. */
  ownerUserId?: string | null;
  /** Akun dokter yang memegang sesi, jadwal, atau pasien itu. */
  doctorUserId?: string | null;
};

export function scopeFor(role: UserRole, action: Action): Scope | null {
  // Object.hasOwn menutup nama bawaan seperti "constructor" bila tipe dilewati.
  if (!Object.hasOwn(PERMISSIONS, action)) return null;
  const rule: Partial<Record<UserRole, Scope>> = PERMISSIONS[action];
  return Object.hasOwn(rule, role) ? (rule[role] ?? null) : null;
}

/**
 * Menolak dengan AccessError bila tidak diizinkan. Data pemilik yang tidak disertakan
 * dianggap bukan miliknya, jadi kelupaan berakhir sebagai penolakan.
 */
export function authorize(actor: Actor, action: Action, resource: Resource): Scope {
  const scope = scopeFor(actor.role, action);
  const allowed =
    scope !== null &&
    resource.clinicId === actor.clinicId &&
    (scope === "own"
      ? resource.ownerUserId === actor.userId
      : scope === "own_doctor"
        ? resource.doctorUserId === actor.userId
        : true);
  if (!allowed) throw new AccessError("FORBIDDEN");
  return scope;
}
