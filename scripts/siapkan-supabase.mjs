// Mengisi .env untuk database Supabase, lalu menjalankan migrasi dan pemeriksaan.
// Pemakaian: npm run supabase:setup -- <project-ref> "<letak sertifikat .crt>"
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { createPrompt, ENV_FILE, npmRun, readEnv, requireIgnored, updateEnv } from "./lib/env-file.mjs";

const REGION = "ap-southeast-1";
// Supabase membagi project ke beberapa pooler, dan nomornya hanya terlihat di dashboard.
const HOSTS = ["aws-1", "aws-0"].map((prefix) => `${prefix}-${REGION}.pooler.supabase.com`);
const LOCAL = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/;

async function connect(host, port, user, password, ca) {
  const client = new pg.Client({ host, port, user, password, database: "postgres", ssl: { ca, rejectUnauthorized: true }, connectionTimeoutMillis: 15_000 });
  try {
    await client.connect();
    await client.query("SELECT 1");
    return null;
  } catch (error) {
    return error;
  } finally {
    await client.end().catch(() => {});
  }
}

async function main() {
  const [ref, certificate = join(homedir(), "Downloads", "prod-ca-2021.crt")] = process.argv.slice(2);
  if (!/^[a-z]{20}$/.test(ref ?? "")) throw new Error("Tulis project ref-nya: npm run supabase:setup -- <project-ref>");
  requireIgnored();
  if (!existsSync(certificate)) throw new Error(`Sertifikat tidak ditemukan di ${certificate}`);
  const ca = readFileSync(certificate, "utf8").replaceAll("\r", "").trim();
  if (!/^-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----$/.test(ca)) throw new Error("Isi berkas sertifikatnya tidak lengkap.");

  const user = `postgres.${ref}`;
  console.log(`Project ${ref}, disimpan ke ${ENV_FILE}`);
  const prompt = createPrompt();
  let password;
  let host;
  try {
    // Dibatasi, karena Supabase memblokir sementara alamat yang terlalu sering salah sandi.
    for (let attempt = 1; !host && attempt <= 3; attempt++) {
      password = await prompt.ask("Database password Supabase (tidak akan tampil saat diketik): ", { secret: true });
      if (!password) continue;
      let wrongPassword = false;
      const reasons = [];
      for (const candidate of HOSTS) {
        const error = await connect(candidate, 5432, user, password, ca);
        if (!error) {
          host = candidate;
          break;
        }
        reasons.push(`${candidate}: ${error.message}`);
        if (error.code === "28P01") {
          wrongPassword = true;
          break;
        }
      }
      if (host) break;
      if (!wrongPassword) throw new Error(`Belum bisa tersambung.\n${reasons.join("\n")}`);
      console.log("Password salah. Coba lagi, atau reset di Database Settings.");
    }
    if (!host) throw new Error(`Tidak tersambung. Isi ${ENV_FILE} belum diubah.`);
  } finally {
    prompt.close();
  }
  const pooled = await connect(host, 6543, user, password, ca);
  if (pooled) throw new Error(`Session pooler tersambung, tetapi Transaction pooler tidak: ${pooled.message}`);
  console.log(`Tersambung ke ${host}, terenkripsi, dan sertifikatnya cocok.`);

  const old = readEnv();
  const address = (port, extra = "") => `postgresql://${user}:${encodeURIComponent(password)}@${host}:${port}/postgres${extra}`;
  const alreadyRemote = Boolean(old.DATABASE_URL) && !LOCAL.test(old.DATABASE_URL);
  const changes = {
    DATABASE_URL: address(6543),
    DIRECT_URL: address(5432, "?sslmode=require"),
    DATABASE_CA_CERT: ca,
    BETTER_AUTH_SECRET: alreadyRemote && old.BETTER_AUTH_SECRET ? old.BETTER_AUTH_SECRET : randomBytes(32).toString("base64"),
    BETTER_AUTH_URL: alreadyRemote && old.BETTER_AUTH_URL ? old.BETTER_AUTH_URL : "http://localhost:3000",
    CRON_SECRET: old.CRON_SECRET || randomBytes(32).toString("base64"),
  };
  // Pengujian menghapus seluruh isi databasenya, jadi alamat ini hanya boleh lokal.
  if (old.TEST_DATABASE_URL && !LOCAL.test(old.TEST_DATABASE_URL)) changes.TEST_DATABASE_URL = "";
  const backup = updateEnv(changes);
  console.log(`${ENV_FILE} terisi.${backup ? ` Isi lamanya tersimpan di ${backup}.` : ""}`);

  if (!npmRun("db:generate") || !npmRun("db:deploy")) throw new Error("Migrasi berhenti. Kirim pesan di atas, tanpa isi .env.");
  if (!npmRun("db:check")) throw new Error("Ada pemeriksaan yang GAGAL. Kirim hasil di atas, tanpa isi .env.");
  console.log("\nDatabase siap. Lanjut: npm run supabase:realtime");
}

main().catch((error) => {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
});
