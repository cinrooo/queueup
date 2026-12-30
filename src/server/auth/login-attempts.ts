import "server-only";
import { createHash } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";

export const MAX_LOGIN_ATTEMPTS = 20;
const WINDOW_MS = 15 * 60_000;

// Email yang dicoba orang belum tentu milik pengguna, jadi yang disimpan hanya sidik jarinya.
const keyFor = (email: string) => `akun:${createHash("sha256").update(email.trim().toLowerCase()).digest("hex")}`;

/**
 * Menahan penebak yang berganti-ganti alamat IP. Dihitung sebelum kata sandi diperiksa, dalam
 * satu perintah, jadi percobaan serentak tidak bisa menyelinap. Email yang tidak terdaftar
 * diperlakukan sama. Yang sudah masuk tidak terganggu, dan tahanannya habis sendiri.
 */
export async function takeLoginAttempt(db: PrismaClient, email: string): Promise<boolean> {
  const [row] = await db.$queryRaw<{ count: number }[]>`
    INSERT INTO auth_rate_limits (key, count, last_request)
    VALUES (${keyFor(email)}, 1, floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint)
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN auth_rate_limits.last_request < excluded.last_request - ${WINDOW_MS}::bigint THEN 1 ELSE auth_rate_limits.count + 1 END,
      last_request = CASE WHEN auth_rate_limits.last_request < excluded.last_request - ${WINDOW_MS}::bigint
                          THEN excluded.last_request ELSE auth_rate_limits.last_request END
    RETURNING count`;
  return row!.count <= MAX_LOGIN_ATTEMPTS;
}

export async function clearLoginAttempts(db: Pick<PrismaClient, "$executeRaw">, email: string) {
  await db.$executeRaw`DELETE FROM auth_rate_limits WHERE key = ${keyFor(email)}`;
}
