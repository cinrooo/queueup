import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import type { Actor } from "@/server/policies/authorize";
import { loadActor } from "./account-status";
import type { Auth } from "./auth";
import { AccessError } from "./errors";

/**
 * Pintu pertama setiap permintaan: login sah, lalu demo dan akun masih berlaku.
 * Peran dan klinik selalu dari database, tidak pernah dari cookie atau browser.
 */
export async function requireActor(
  { auth, db }: { auth: Auth; db: PrismaClient },
  headers: Headers,
): Promise<Actor> {
  const session = await auth.api.getSession({ headers });
  if (!session) throw new AccessError("UNAUTHENTICATED");
  return loadActor(db, session.user.id);
}
