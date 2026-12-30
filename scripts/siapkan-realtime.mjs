// Memandu penyalaan Supabase Realtime. Kunci privatnya hanya lewat clipboard, tidak pernah tampil.
import { spawnSync } from "node:child_process";
import { createPrompt, createSigningKey, npmRun, readEnv, requireIgnored, updateEnv } from "./lib/env-file.mjs";

const [command, args] = { win32: ["clip", []], darwin: ["pbcopy", []] }[process.platform] ?? ["xclip", ["-selection", "clipboard"]];
const copy = (text) => spawnSync(command, args, { input: text, stdio: ["pipe", "ignore", "ignore"] }).status === 0;

async function main() {
  requireIgnored();
  const env = readEnv();
  const ref = /\/\/postgres\.([a-z]{20}):/.exec(env.DATABASE_URL ?? "")?.[1];
  if (!ref) throw new Error("DATABASE_URL belum mengarah ke Supabase. Jalankan npm run supabase:setup dulu.");
  const prompt = createPrompt();
  try {
    console.log(`Buka https://supabase.com/dashboard/project/${ref}/settings/api-keys`);
    let publishable = env.SUPABASE_PUBLISHABLE_KEY ?? "";
    while (!/^sb_publishable_[\w-]{10,}$/.test(publishable)) {
      publishable = await prompt.ask("Tempel publishable key (diawali sb_publishable_): ");
      if (publishable.startsWith("sb_secret_")) console.log("Itu secret key, dan aplikasi ini tidak memakainya. Salin yang publishable.");
    }
    // Kunci yang sudah pernah dibuat dipakai lagi, supaya mengulang skrip tidak membatalkan yang sudah diimpor.
    const key = env.SUPABASE_JWT_KEY || JSON.stringify(createSigningKey());
    updateEnv({ SUPABASE_URL: `https://${ref}.supabase.co`, SUPABASE_PUBLISHABLE_KEY: publishable, SUPABASE_JWT_KEY: key });
    if (!copy(key)) throw new Error("Clipboard tidak bisa dipakai. Kuncinya ada di .env, di SUPABASE_JWT_KEY.");
    console.log(`
Kunci privat sudah ada di clipboard. Jangan ditempel ke chat atau tempat lain.

1. Buka https://supabase.com/dashboard/project/${ref}/settings/jwt
2. Bila ada tombol "Migrate JWT secret", tekan dulu.
3. Bila sudah ada standby key buatan Supabase, pindahkan ke "Previously used" supaya tempatnya kosong.
4. Buat standby key baru, pilih ES256, pilih impor kunci sendiri, lalu tempel (Ctrl+V).
5. Tekan "Rotate key". Bila ditolak, tunggu 5 menit, karena Supabase membatasi perubahan kunci.
6. Buka https://supabase.com/dashboard/project/${ref}/realtime/settings
   lalu matikan "Allow public access" dan simpan.
`);
    await prompt.ask("Tekan Enter setelah semuanya selesai: ");
    copy(" ");
  } finally {
    prompt.close();
  }
  if (!npmRun("db:check")) throw new Error("Bila yang GAGAL hanya Supabase Realtime, tunggu 10 menit lalu ulangi npm run db:check. Kunci baru perlu waktu untuk menyebar.");
}

main().catch((error) => {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
});
