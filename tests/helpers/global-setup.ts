import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Client } from "pg";
import { getTestDatabaseUrl } from "./test-database-url";

const MIGRATIONS = join(process.cwd(), "prisma/migrations");

/** Mengosongkan database pengujian, lalu menjalankan berkas migrasi yang sama dengan server. */
export default async function setup() {
  const client = new Client({ connectionString: getTestDatabaseUrl() });
  await client.connect();
  try {
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await client.query(await readFile(join(process.cwd(), "tests/helpers/supabase-stub.sql"), "utf8"));
    const entries = await readdir(MIGRATIONS, { withFileTypes: true });
    const names = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
    for (const name of names) {
      await client.query(await readFile(join(MIGRATIONS, name, "migration.sql"), "utf8"));
    }
  } finally {
    await client.end();
  }
}
