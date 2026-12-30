import { randomUUID } from "node:crypto";
import type { PrismaClient, UserRole } from "@/generated/prisma/client";
import { createAccount } from "@/server/services/accounts";

export const PASSWORD = "sandi-fiktif-123";

export function createLogin(db: PrismaClient, clinicId: string, role: UserRole = "PATIENT") {
  return db.$transaction((tx) =>
    createAccount(tx, { clinicId, role, name: `Orang ${role}`, email: `${randomUUID()}@contoh.test`, password: PASSWORD }),
  );
}

/** Alamat IP acak, supaya batas percobaan satu pengujian tidak mengganggu yang lain. */
export const randomIp = () => `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 256)).join(".")}`;

/** Mengubah Set-Cookie menjadi header Cookie untuk permintaan berikutnya. */
export const cookieFrom = (response: Response) =>
  response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
