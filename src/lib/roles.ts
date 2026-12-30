import type { UserRole } from "@/generated/prisma/enums";

/** Halaman pertama setiap peran setelah masuk. */
export const ROLE_HOME = {
  PATIENT: "/dashboard",
  DOCTOR: "/dokter",
  RECEPTIONIST: "/loket",
  ADMIN: "/admin",
} as const satisfies Record<UserRole, string>;

export const ROLE_LABEL: Record<UserRole, string> = {
  PATIENT: "Pasien",
  DOCTOR: "Dokter",
  RECEPTIONIST: "Resepsionis",
  ADMIN: "Admin",
};

export const LOGIN_PATH = "/masuk";
export const AUTH_COOKIE_PREFIX = "queueup";
