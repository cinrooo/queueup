import type { PrismaClient } from "@/generated/prisma/client";
import { requireActor } from "@/server/auth/actor";
import { createAuth } from "@/server/auth/auth";
import { handleAuthRequest } from "@/server/auth/handler";
import { randomIp } from "./login";

export const ORIGIN = "http://localhost:3000";

export function createHttpAuth(db: PrismaClient) {
  const auth = createAuth(db, { BETTER_AUTH_SECRET: "rahasia-khusus-pengujian-bukan-untuk-server", BETTER_AUTH_URL: ORIGIN });
  const post = (path: string, body: object, headers: Record<string, string> = {}) =>
    handleAuthRequest(
      new Request(`${ORIGIN}/api/auth${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: ORIGIN, "x-forwarded-for": randomIp(), ...headers },
        body: JSON.stringify(body),
      }),
      () => auth,
    );
  const actorFrom = (cookie: string) => requireActor({ auth, db }, new Headers({ cookie }));
  return { auth, post, actorFrom };
}
