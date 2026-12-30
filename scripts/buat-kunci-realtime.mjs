// Membuat kunci tanda tangan token real-time (ES256). Jalankan: npm run realtime:key
import { generateKeyPairSync, randomUUID } from "node:crypto";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = { ...privateKey.export({ format: "jwk" }), kid: randomUUID(), alg: "ES256", use: "sig", key_ops: ["sign"] };

console.log(`Kunci ini rahasia. Tempel ke dua tempat, dan jangan masukkan ke Git atau chat:

1. Supabase, Project Settings > JWT Keys: buat standby key dengan mengimpor JSON ini,
   lalu tekan Rotate key.
2. Variabel SUPABASE_JWT_KEY di server (di .env, apit dengan tanda kutip tunggal).

${JSON.stringify(jwk)}`);
