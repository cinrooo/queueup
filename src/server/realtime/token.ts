import "server-only";
import { createPrivateKey, sign, type JsonWebKey } from "node:crypto";
import type { RealtimeEnv } from "@/lib/env";
import { MINUTE } from "@/lib/rules/time";

/**
 * Pendek, karena Supabase menyimpan hasil pemeriksaan izin selama token masih berlaku:
 * akses yang dicabut baru benar-benar terputus saat tokennya habis.
 */
export const TOKEN_LIFETIME = 5 * MINUTE;

const base64url = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

/**
 * Token yang hanya berguna untuk mendengar channel satu klinik. Isinya sengaja tanpa id
 * pengguna, nama, atau peran, karena token layar TV ikut terkirim ke layar publik.
 */
export function createRealtimeToken(
  key: RealtimeEnv["SUPABASE_JWT_KEY"],
  input: { clinicId: string; now: Date; demoExpiresAt: Date | null },
) {
  const limit = input.now.getTime() + TOKEN_LIFETIME;
  const expiresAt = Math.floor(Math.min(limit, input.demoExpiresAt?.getTime() ?? limit) / 1000);
  const body = `${base64url({ alg: "ES256", typ: "JWT", kid: key.kid })}.${base64url({
    role: "authenticated",
    clinic_id: input.clinicId,
    iat: Math.floor(input.now.getTime() / 1000),
    exp: expiresAt,
  })}`;
  const signature = sign("sha256", Buffer.from(body), {
    key: createPrivateKey({ key: key as JsonWebKey, format: "jwk" }),
    dsaEncoding: "ieee-p1363",
  });
  return { token: `${body}.${signature.toString("base64url")}`, expiresAt: expiresAt * 1000 };
}
