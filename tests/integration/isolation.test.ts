import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { countRows, createClinic, createPool, inTransaction, insert, rawBooking, type Clinic } from "../helpers/fixtures";

const pool = createPool();
afterAll(() => pool.end());

const HOUR = 3_600_000;
const demo = (hoursOld: number) => ({
  created_at: new Date(Date.now() - hoursOld * HOUR),
  demo_expires_at: new Date(Date.now() + (2 - hoursOld) * HOUR),
});

/** Mengisi semua tabel yang belum diisi createClinic. */
async function fillEverything(clinic: Clinic) {
  const { clinicId } = clinic;
  await inTransaction(pool, (client) => rawBooking(client, clinic, clinic.patients[0]!));
  await insert(pool, "clinic_staff", { clinic_id: clinicId, user_id: clinic.receptionistId, position: "Resepsionis" });
  await insert(pool, "clinic_services", { clinic_id: clinicId, name: "Konsultasi" });
  await insert(pool, "clinic_hours", { clinic_id: clinicId, day_of_week: 1, open_minute: 480, close_minute: 1200 });
  await insert(pool, "doctor_schedules", {
    clinic_id: clinicId, doctor_id: clinic.doctorId, room_id: clinic.roomId,
    day_of_week: 1, slot: "MORNING", start_minute: 480, end_minute: 660, quota: 12,
  });
}

async function clinicTables(): Promise<string[]> {
  const { rows } = await pool.query(
    `SELECT table_name FROM information_schema.columns
     WHERE table_schema = 'public' AND column_name = 'clinic_id' ORDER BY table_name`);
  return rows.map((row) => row.table_name);
}

describe("isolasi antar klinik", () => {
  it("menyertakan clinic_id di setiap relasi antartabel", async () => {
    const { rows } = await pool.query(
      `SELECT c.conname, c.confrelid::regclass::text AS target,
              ARRAY(SELECT a.attname::text FROM unnest(c.conkey) k JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k) AS source_columns,
              ARRAY(SELECT a.attname::text FROM unnest(c.confkey) k JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k) AS target_columns
       FROM pg_constraint c WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace`);
    expect(rows.filter((row) => row.target === "clinics")).toHaveLength(14);
    // Tabel Better Auth hanya menunjuk ke users, jadi kliniknya mengikuti pemilik akun.
    const authRelations = ["auth_accounts_user_id_fkey", "auth_sessions_user_id_fkey"];
    const relations = rows.filter((row) => row.target !== "clinics" && !authRelations.includes(row.conname));
    expect(relations.length).toBeGreaterThan(15);
    for (const relation of relations) {
      expect(relation.source_columns, relation.conname).toContain("clinic_id");
      expect(relation.target_columns, relation.conname).toContain("clinic_id");
    }
  });

  it("menolak reservasi yang mencampur data dua klinik", async () => {
    const [mine, other] = [await createClinic(pool), await createClinic(pool)];
    const row = {
      clinic_id: mine.clinicId, patient_id: mine.patients[0]!.id, practice_session_id: mine.sessionId,
      source: "ONLINE", created_by_id: mine.patients[0]!.userId,
    };
    await expect(insert(pool, "appointments", { ...row, practice_session_id: other.sessionId })).rejects.toMatchObject({ code: "23503" });
    await expect(insert(pool, "appointments", { ...row, patient_id: other.patients[0]!.id })).rejects.toMatchObject({ code: "23503" });
    await expect(insert(pool, "appointments", { ...row, created_by_id: other.receptionistId })).rejects.toMatchObject({ code: "23503" });
    await insert(pool, "appointments", row);
  });
});

describe("penghapusan", () => {
  it("menolak menghapus klinik utama dan demo yang masih berlaku", async () => {
    const main = await createClinic(pool);
    const active = await createClinic(pool, { clinic: demo(1) });
    for (const { clinicId } of [main, active]) {
      await expect(pool.query("DELETE FROM clinics WHERE id = $1", [clinicId])).rejects.toThrow("Hanya demo kedaluwarsa");
    }
  });

  it("menghapus seluruh isi demo kedaluwarsa tanpa menyentuh klinik lain", async () => {
    const [expired, main] = [await createClinic(pool, { clinic: demo(3) }), await createClinic(pool)];
    await fillEverything(expired);
    await fillEverything(main);
    const tables = await clinicTables();
    expect(tables).toHaveLength(14);
    const count = async (id: string) =>
      Promise.all(tables.map(async (table) =>
        (await pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE clinic_id = $1`, [id])).rows[0].n as number));

    const before = await count(main.clinicId);
    expect(Math.min(...before, ...(await count(expired.clinicId)))).toBeGreaterThan(0);
    await pool.query("DELETE FROM clinics WHERE id = $1", [expired.clinicId]);
    expect(await count(expired.clinicId)).toEqual(tables.map(() => 0));
    expect(await count(main.clinicId)).toEqual(before);
  });

  it("menolak menghapus nomor dan activity log, juga di demo kedaluwarsa yang belum dihapus", async () => {
    for (const clinic of [await createClinic(pool), await createClinic(pool, { clinic: demo(3) })]) {
      await fillEverything(clinic);
      const before = await countRows(pool, clinic.clinicId);
      for (const table of ["queue_records", "activity_logs"]) {
        await expect(pool.query(`DELETE FROM ${table} WHERE clinic_id = $1`, [clinic.clinicId])).rejects.toMatchObject({ code: "23001" });
      }
      expect(await countRows(pool, clinic.clinicId)).toEqual(before);
    }
  });

  it("menolak mengubah activity log dan mengosongkan tabel penting", async () => {
    const clinic = await createClinic(pool);
    await fillEverything(clinic);
    await expect(pool.query("UPDATE activity_logs SET action = 'x' WHERE clinic_id = $1", [clinic.clinicId])).rejects.toMatchObject({ code: "23001" });
    for (const table of ["activity_logs", "queue_records", "clinics"]) {
      await expect(pool.query(`TRUNCATE ${table} CASCADE`)).rejects.toMatchObject({ code: "23001" });
    }
  });
});

describe("masa berlaku demo", () => {
  it("paling lama 2 jam, tidak bisa diperpanjang, dan boleh diakhiri lebih cepat", async () => {
    await expect(insert(pool, "clinics", { name: "Demo", demo_expires_at: new Date(Date.now() + 2 * HOUR + 60_000) })).rejects.toMatchObject({ constraint: "clinics_demo_duration_check" });
    const { clinicId } = await createClinic(pool, { clinic: demo(1) });
    const shift = (interval: string) =>
      pool.query("UPDATE clinics SET demo_expires_at = demo_expires_at + $2::interval WHERE id = $1", [clinicId, interval]);
    await expect(shift("1 second")).rejects.toThrow("hanya bisa dipercepat");
    await shift("-30 minutes");
  });

  it("tidak bisa ditambahkan ke klinik utama atau dilepas dari demo", async () => {
    const main = await createClinic(pool);
    await expect(pool.query("UPDATE clinics SET demo_expires_at = now() WHERE id = $1", [main.clinicId])).rejects.toThrow("hanya bisa dipercepat");
    await expect(pool.query("UPDATE clinics SET demo_lease_holder = $2, demo_lease_until = now() WHERE id = $1", [main.clinicId, randomUUID()])).rejects.toMatchObject({ constraint: "clinics_demo_columns_check" });
    const active = await createClinic(pool, { clinic: demo(1) });
    await expect(pool.query("UPDATE clinics SET demo_expires_at = NULL WHERE id = $1", [active.clinicId])).rejects.toThrow("hanya bisa dipercepat");
  });
});

describe("akses lewat API publik Supabase", () => {
  it("tidak memperlihatkan satu baris pun walau peran publik punya izin tabel", async () => {
    const clinic = await createClinic(pool);
    await fillEverything(clinic);
    const { rows } = await pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
    expect(rows).toHaveLength(19); // 15 tabel rancangan dan 4 milik Better Auth
    const client = await pool.connect();
    try {
      // Peran percobaan ini meniru "anon" Supabase dan hilang saat ROLLBACK.
      await client.query("BEGIN");
      await client.query("CREATE ROLE queueup_anon_uji NOLOGIN");
      await client.query("GRANT USAGE ON SCHEMA public TO queueup_anon_uji");
      await client.query("GRANT ALL ON ALL TABLES IN SCHEMA public TO queueup_anon_uji");
      await client.query("SET LOCAL ROLE queueup_anon_uji");
      for (const { tablename } of rows) {
        const result = await client.query(`SELECT 1 FROM ${tablename} LIMIT 1`);
        expect(result.rowCount, tablename).toBe(0);
      }
      await expect(client.query("INSERT INTO clinics (name) VALUES ('Penyusup')")).rejects.toThrow("row-level security");
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});

describe("kode layar TV", () => {
  it("dibuat acak oleh database dan menolak kode pendek", async () => {
    const { rows } = await pool.query("INSERT INTO clinics (name) VALUES ('A'), ('B') RETURNING tv_code");
    expect(rows[0].tv_code).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0].tv_code).not.toBe(rows[1].tv_code);
    await expect(insert(pool, "clinics", { name: "C", tv_code: "klinik-1" })).rejects.toMatchObject({ constraint: "clinics_tv_code_check" });
  });
});
