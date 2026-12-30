import "dotenv/config";
import { existsSync, readdirSync } from "node:fs";
import { databaseConnection, isLocalHost, parseAuthEnv, parseDatabaseEnv, parseRealtimeEnv } from "@/lib/env";
import { getDb } from "@/server/db";
import { listenOnce } from "@/server/realtime/self-test";

// Memeriksa konfigurasi dan database sebelum deployment. Hanya membaca, kecuali satu sinyal uji
// real-time yang tidak mengubah data. Isi rahasia tidak pernah ditampilkan.

let failed = false;
const report = (status: "OK" | "GAGAL" | "BLOCKED" | "LEWAT", name: string, detail = "") => {
  if (status === "GAGAL") failed = true;
  console.log(`${status.padEnd(8)} ${name}${detail ? `: ${detail}` : ""}`);
};
const attempt = async (name: string, work: () => Promise<string | void> | string | void) => {
  try {
    report("OK", name, (await work()) ?? "");
    return true;
  } catch (error) {
    report("GAGAL", name, (error as Error).message.split("\n").filter(Boolean).slice(-3).join(" | "));
    return false;
  }
};
const must = (condition: boolean, message: string) => {
  if (!condition) throw new Error(message);
};

async function main() {
  const { env } = process;
  await attempt("Login", () => void parseAuthEnv(env));
  if ((env.CRON_SECRET ?? "").length >= 16) report("OK", "Pekerjaan harian");
  else report("BLOCKED", "Pekerjaan harian", "CRON_SECRET kosong atau di bawah 16 karakter, jadi jalurnya tertutup");

  if (!(await attempt("Alamat database", () => (isLocalHost(parseDatabaseEnv(env).DATABASE_URL) ? "lokal" : `terenkripsi, ${new URL(databaseConnection(parseDatabaseEnv(env)).connectionString).hostname}`)))) return;
  const db = getDb();
  try {
    const connected = await attempt("Sambungan database", async () => {
      const [row] = await db.$queryRaw<{ version: string }[]>`SELECT current_setting('server_version') AS version`;
      return `PostgreSQL ${row!.version}`;
    });
    if (!connected) return console.log("         Bila pesannya tentang sertifikat, isi DATABASE_CA_CERT. Lihat docs/DEPLOYMENT.md.");

    await attempt("Migrasi", async () => {
      const wanted = readdirSync("prisma/migrations").filter((name) => existsSync(`prisma/migrations/${name}/migration.sql`));
      const rows = await db.$queryRaw<{ name: string }[]>`SELECT migration_name AS name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`;
      const missing = wanted.filter((name) => !rows.some((row) => row.name === name));
      must(missing.length === 0, `belum dijalankan: ${missing.join(", ")}. Jalankan npm run db:deploy`);
      return `${wanted.length} migrasi`;
    });
    await attempt("Zona waktu database", async () => {
      const [row] = await db.$queryRaw<{ zone: string }[]>`SELECT current_setting('TimeZone') AS zone`;
      // Pengaturan ini tidak ikut tersalin saat database dipulihkan dari cadangan.
      must(row!.zone === "UTC", `${row!.zone}, seharusnya UTC. Jalankan: ALTER DATABASE nama_database SET timezone = 'UTC'`);
      return "UTC";
    });
    await attempt("Tabel tertutup dari API publik", async () => {
      const rows = await db.$queryRaw<{ name: string }[]>`
        SELECT c.relname AS name FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
          AND NOT c.relrowsecurity AND c.relname <> '_prisma_migrations'`;
      must(rows.length === 0, `RLS belum aktif di ${rows.map((row) => row.name).join(", ")}`);
    });
    const clinic = await db.clinic.findFirst({ where: { demoExpiresAt: null }, select: { id: true } });
    if (clinic) report("OK", "Klinik utama");
    else report("LEWAT", "Klinik utama", "belum ada. Demo tetap jalan; pendaftaran pasien butuh npm run db:create-clinic");

    let realtime: ReturnType<typeof parseRealtimeEnv> = null;
    if (!(await attempt("Pengaturan real-time", () => { realtime = parseRealtimeEnv(env); return realtime ? "terisi" : "kosong"; }))) return;
    if (!realtime) return report("BLOCKED", "Supabase Realtime", "tiga variabel SUPABASE_ belum diisi, layar memakai pengecekan tiap 15 detik");
    await attempt("Supabase Realtime", () => listenOnce(db));
  } finally {
    await db.$disconnect();
  }
}

main()
  .catch((error: Error) => { report("GAGAL", "Pemeriksaan", error.message); })
  .finally(() => { process.exit(failed ? 1 : 0); });
