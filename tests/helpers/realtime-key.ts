import { createECDH, createHash, createPublicKey } from "node:crypto";

/** Kunci khusus pengujian, dihitung dari teks tetap sehingga tidak ada kunci di repository. */
const ecdh = createECDH("prime256v1");
ecdh.setPrivateKey(createHash("sha256").update("kunci real-time khusus pengujian").digest());
const point = ecdh.getPublicKey();
const part = (from: number, to: number) => point.subarray(from, to).toString("base64url");

const publicJwk = { kty: "EC" as const, crv: "P-256" as const, x: part(1, 33), y: part(33, 65) };
export const TEST_KEY = { ...publicJwk, kid: "kunci-uji", d: ecdh.getPrivateKey().toString("base64url") };
export const TEST_PUBLIC_KEY = createPublicKey({ key: publicJwk, format: "jwk" });

export const REALTIME_PORT = 3211;
export const REALTIME_ENV = {
  SUPABASE_URL: `http://localhost:${REALTIME_PORT}`,
  SUPABASE_PUBLISHABLE_KEY: "kunci-publik-uji",
  SUPABASE_JWT_KEY: JSON.stringify(TEST_KEY),
};
