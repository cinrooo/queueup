import "server-only";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint, createAuthMiddleware, formCsrfMiddleware, getSessionFromCtx } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { registerSchema } from "@/lib/validation/register";
import { registerPatient } from "@/server/services/accounts";
import { createDemo, findDemoAccount } from "@/server/services/demo";
import { RuleError } from "@/server/services/errors";
import { loadActor } from "./account-status";
import { AccessError } from "./errors";
import { clearLoginAttempts, takeLoginAttempt } from "./login-attempts";

const SIGN_IN = "/sign-in/email";

/**
 * Tiga jalur yang membuat sesi login di luar halaman masuk. Ditulis sebagai plugin supaya
 * ikut memakai pemeriksaan situs asal, pembatasan percobaan, dan cookie Better Auth.
 */
export function queueupPlugin(db: PrismaClient) {
  async function guarded<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof RuleError) throw new APIError("CONFLICT", { code: error.code, message: error.code });
      if (error instanceof AccessError) throw new APIError("FORBIDDEN", { code: error.code, message: error.code });
      throw error;
    }
  }

  return {
    id: "queueup",
    hooks: {
      before: [{
        matcher: (ctx) => ctx.path === SIGN_IN,
        handler: createAuthMiddleware(async (ctx) => {
          const email: unknown = ctx.body?.email;
          if (typeof email === "string" && !(await takeLoginAttempt(db, email))) {
            throw new APIError("TOO_MANY_REQUESTS", { code: "RATE_LIMITED", message: "RATE_LIMITED" });
          }
        }),
      }],
      after: [{
        matcher: (ctx) => ctx.path === SIGN_IN,
        handler: createAuthMiddleware(async (ctx) => {
          if (ctx.context.newSession) await clearLoginAttempts(db, ctx.context.newSession.user.email);
        }),
      }],
    },
    endpoints: {
      registerPatient: createAuthEndpoint(
        "/register",
        { method: "POST", body: registerSchema, use: [formCsrfMiddleware] },
        async (ctx) => {
          const user = await guarded(() => registerPatient(db, ctx.body));
          const session = await ctx.context.internalAdapter.createSession(user.id);
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ ok: true });
        },
      ),
      startDemo: createAuthEndpoint(
        "/demo/start",
        { method: "POST", body: z.object({}).optional(), use: [formCsrfMiddleware] },
        async (ctx) => {
          const { visitorUserId } = await guarded(() => createDemo(db));
          const user = await db.user.findUniqueOrThrow({ where: { id: visitorUserId } });
          const session = await ctx.context.internalAdapter.createSession(user.id);
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ ok: true });
        },
      ),
      switchDemoRole: createAuthEndpoint(
        "/demo/role",
        {
          method: "POST",
          body: z.object({ role: z.enum(["PATIENT", "DOCTOR", "RECEPTIONIST", "ADMIN"]) }),
          use: [formCsrfMiddleware],
        },
        async (ctx) => {
          const current = await getSessionFromCtx(ctx);
          if (!current) throw new APIError("UNAUTHORIZED", { code: "UNAUTHENTICATED", message: "UNAUTHENTICATED" });
          const actor = await guarded(() => loadActor(db, current.user.id));
          // null juga untuk klinik utama, jadi akun sungguhan tidak pernah bisa berganti peran.
          const user = await findDemoAccount(db, actor, ctx.body.role);
          if (!user) throw new APIError("FORBIDDEN", { code: "FORBIDDEN", message: "FORBIDDEN" });
          const session = await ctx.context.internalAdapter.createSession(user.id);
          await ctx.context.internalAdapter.deleteSession(current.session.token);
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ ok: true });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}
