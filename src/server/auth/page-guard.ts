import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import type { UserRole } from "@/generated/prisma/enums";
import { LOGIN_PATH, ROLE_HOME } from "@/lib/roles";
import { getDb } from "@/server/db";
import type { Actor } from "@/server/policies/authorize";
import { requireActor } from "./actor";
import { getAuth } from "./auth";
import { AccessError, type AccessErrorCode } from "./errors";

type Result = { actor: Actor } | { denied: AccessErrorCode };

/** Dihitung sekali per permintaan, walaupun dipanggil dari beberapa komponen. */
export const getPageActor = cache(async (): Promise<Result> => {
  // Dibaca paling awal, supaya Next.js tidak pernah membuat halaman ini saat build.
  const requestHeaders = await headers();
  try {
    return { actor: await requireActor({ auth: getAuth(), db: getDb() }, requestHeaders) };
  } catch (error) {
    if (error instanceof AccessError) return { denied: error.code };
    throw error;
  }
});

/**
 * Dipanggil di setiap page.tsx yang dilindungi, bukan di layout.tsx: layout tidak
 * dijalankan ulang saat pengguna berpindah halaman.
 */
export async function requirePageRole(...roles: UserRole[]): Promise<Actor> {
  const result = await getPageActor();
  if ("denied" in result) redirect(`${LOGIN_PATH}?alasan=${result.denied.toLowerCase()}`);
  if (!roles.includes(result.actor.role)) redirect(ROLE_HOME[result.actor.role]);
  return result.actor;
}
