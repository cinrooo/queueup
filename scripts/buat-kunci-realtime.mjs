// Membuat kunci tanda tangan token real-time (ES256). Jalankan: npm run realtime:key
import { createSigningKey } from "./lib/env-file.mjs";

const jwk = createSigningKey();

console.log(`Kunci ini rahasia. Tempel ke dua tempat, dan jangan masukkan ke Git atau chat:

1. Supabase, Project Settings > JWT Keys: buat standby key dengan mengimpor JSON ini,
   lalu tekan Rotate key.
2. Variabel SUPABASE_JWT_KEY di server (di .env, apit dengan tanda kutip tunggal).

${JSON.stringify(jwk)}`);
