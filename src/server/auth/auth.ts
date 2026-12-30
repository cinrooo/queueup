import "server-only";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError } from "better-auth/api";
import type { PrismaClient } from "@/generated/prisma/client";
import { parseAuthEnv, type AuthEnv } from "@/lib/env";
import { AUTH_COOKIE_PREFIX } from "@/lib/roles";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/validation/login";
import { getDb } from "@/server/db";
import { loadActor } from "./account-status";
import { AccessError } from "./errors";
import { queueupPlugin } from "./plugin";

/** Better Auth hanya mengurus login dan sesi login. Izin diputuskan di server/policies. */
export function createAuth(db: PrismaClient, env: AuthEnv) {
  return betterAuth({
    appName: "QueueUp",
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    database: prismaAdapter(db, { provider: "postgresql", transaction: true }),
    telemetry: { enabled: false },
    emailAndPassword: {
      enabled: true,
      // Pendaftaran pasien punya jalurnya sendiri di plugin, yang selalu memberi peran pasien.
      disableSignUp: true,
      minPasswordLength: PASSWORD_MIN,
      maxPasswordLength: PASSWORD_MAX,
    },
    user: { modelName: "user" },
    session: {
      modelName: "authSession",
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      // Sesi selalu dibaca dari database, supaya keluar dan pencabutan langsung berlaku.
      cookieCache: { enabled: false },
    },
    account: { modelName: "authAccount" },
    verification: { modelName: "authVerification" },
    rateLimit: {
      enabled: true,
      storage: "database",
      modelName: "authRateLimit",
      window: 60,
      max: 60,
      // Per alamat IP. Batas per akun ada di login-attempts.ts. Cukup longgar untuk satu klinik yang berbagi WiFi.
      customRules: {
        "/sign-in/email": { window: 60, max: 10 },
        "/register": { window: 60, max: 5 },
        // Membuat demo adalah pekerjaan terberat, jadi batasnya per jam.
        "/demo/start": { window: 3600, max: 10 },
      },
    },
    advanced: {
      cookiePrefix: AUTH_COOKIE_PREFIX,
      // Ditulis eksplisit karena Better Auth mematikan keduanya saat NODE_ENV=test,
      // sehingga pengujian tidak akan menyadari bila perlindungan ini rusak.
      disableOriginCheck: false,
      disableCSRFCheck: false,
      database: { generateId: "uuid" },
    },
    plugins: [queueupPlugin(db)],
    databaseHooks: {
      session: {
        create: {
          // Dijalankan setelah kata sandi terbukti benar.
          before: async (session) => {
            try {
              await loadActor(db, session.userId);
            } catch (error) {
              if (!(error instanceof AccessError)) throw error;
              throw new APIError("FORBIDDEN", { code: error.code, message: error.code });
            }
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

let cached: Auth | undefined;

/** Dibuat saat pertama kali dipakai, sehingga `next build` tidak membutuhkan rahasia. */
export function getAuth(): Auth {
  return (cached ??= createAuth(getDb(), parseAuthEnv(process.env)));
}
