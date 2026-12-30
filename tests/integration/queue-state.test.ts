import { afterAll, describe, expect, it } from "vitest";
import {
  change, createClinic, createPatient, createPool, getSession, inTransaction, rawBooking, type Clinic,
} from "../helpers/fixtures";

const pool = createPool();
afterAll(() => pool.end());

const book = async (clinic: Clinic, index = 0) =>
  (await inTransaction(pool, (client) => rawBooking(client, clinic, clinic.patients[index]!)))!.id;

describe("booked_count", () => {
  it.each([
    ["menunggu", [], 1],
    ["dipanggil", ["CHECK_IN", "CALL"], 1],
    ["dilewati", ["CHECK_IN", "CALL", "SKIP"], 1],
    ["sedang konsultasi", ["CHECK_IN", "CALL", "START"], 1],
    ["selesai", ["CHECK_IN", "CALL", "START", "FINISH"], 1],
    ["dibatalkan", ["CANCEL"], 0],
    ["tidak hadir", ["CHECK_IN", "CALL", "NO_SHOW"], 0],
  ] as const)("untuk nomor %s", async (_, steps, expected) => {
    const clinic = await createClinic(pool);
    await change(pool, await book(clinic), ...steps);
    expect(await getSession(pool, clinic.sessionId)).toMatchObject({ booked_count: expected, actual_count: expected });
  });

  it("menolak perubahan langsung dari luar trigger", async () => {
    const clinic = await createClinic(pool);
    await book(clinic);
    await expect(pool.query("UPDATE practice_sessions SET booked_count = 0 WHERE id = $1", [clinic.sessionId])).rejects.toThrow("hanya diubah oleh database");
  });

  it("menolak kuota di bawah jumlah yang sudah terpakai", async () => {
    const clinic = await createClinic(pool, { quota: 2, patients: 2 });
    await book(clinic, 0);
    await book(clinic, 1);
    await expect(pool.query("UPDATE practice_sessions SET quota = 1 WHERE id = $1", [clinic.sessionId])).rejects.toMatchObject({ constraint: "practice_sessions_booked_count_check" });
  });

  it("sama dengan hitungan sebenarnya setelah 300 tindakan acak", async () => {
    // Acak dengan benih tetap, sehingga kegagalan bisa diulang.
    let seed = 20261230;
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
    const clinic = await createClinic(pool, { quota: 5 });
    const ids: string[] = [];
    let accepted = 0;
    for (let index = 0; index < 300; index++) {
      try {
        if (random(3) === 0) {
          const patient = await createPatient(pool, clinic.clinicId);
          const booking = await inTransaction(pool, (client) => rawBooking(client, clinic, patient));
          if (booking) ids.push(booking.id);
        } else if (ids.length > 0) {
          const action = (["CHECK_IN", "CALL", "SKIP", "START", "FINISH", "CANCEL", "NO_SHOW"] as const)[random(7)]!;
          await change(pool, ids[random(ids.length)]!, action);
        }
        accepted++;
      } catch (error) {
        // Tindakan yang melanggar aturan memang harus ditolak, tetapi hanya oleh aturan.
        expect((error as { code?: string }).code).toMatch(/^23/);
      }
      const session = await getSession(pool, clinic.sessionId);
      expect(session.booked_count).toBe(session.actual_count);
      expect(session.booked_count).toBeLessThanOrEqual(5);
    }
    expect(accepted).toBeGreaterThan(50);
    expect(ids.length).toBeGreaterThan(5);
  });
});

describe("status antrean", () => {
  it("hanya mengizinkan satu nomor dipanggil dan satu konsultasi per sesi", async () => {
    const clinic = await createClinic(pool, { patients: 3 });
    const [first, second, third] = [await book(clinic, 0), await book(clinic, 1), await book(clinic, 2)];
    for (const id of [first, second, third]) await change(pool, id, "CHECK_IN");
    await change(pool, first, "CALL");
    await expect(change(pool, second, "CALL")).rejects.toMatchObject({ constraint: "queue_records_one_called_per_session" });
    await change(pool, first, "START");
    await change(pool, second, "CALL");
    await expect(change(pool, second, "START")).rejects.toMatchObject({ constraint: "queue_records_one_consultation_per_session" });
  });

  it("menolak pemanggilan pasien yang belum tercatat hadir", async () => {
    const clinic = await createClinic(pool);
    await expect(change(pool, await book(clinic), "CALL")).rejects.toMatchObject({ constraint: "queue_records_called_check" });
  });

  it("menolak nomor dilewati dua kali", async () => {
    const clinic = await createClinic(pool);
    const id = await book(clinic);
    await change(pool, id, "CHECK_IN", "CALL", "SKIP", "CHECK_IN", "CALL");
    await expect(change(pool, id, "SKIP")).rejects.toMatchObject({ constraint: "queue_records_skip_count_check" });
  });

  it.each([
    ["selesai", ["CHECK_IN", "CALL", "START", "FINISH"]],
    ["dibatalkan", ["CANCEL"]],
    ["tidak hadir", ["NO_SHOW"]],
  ] as const)("tidak membuka kembali nomor yang %s", async (_, steps) => {
    const clinic = await createClinic(pool);
    const id = await book(clinic);
    await change(pool, id, ...steps);
    await expect(pool.query("UPDATE queue_records SET status = 'WAITING' WHERE id = $1", [id])).rejects.toThrow("Status akhir");
  });

  it("memberi nomor baru kepada pasien yang tidak hadir di sesi yang sama", async () => {
    const clinic = await createClinic(pool);
    await change(pool, await book(clinic), "NO_SHOW");
    await book(clinic);
    expect(await getSession(pool, clinic.sessionId)).toMatchObject({ booked_count: 1, last_number: 2 });
  });
});

describe("status sesi", () => {
  const setStatus = (id: string, status: string) =>
    pool.query("UPDATE practice_sessions SET status = $2::session_status WHERE id = $1", [id, status]);

  it("tidak bisa selesai selama masih ada nomor aktif", async () => {
    const clinic = await createClinic(pool);
    const id = await book(clinic);
    await setStatus(clinic.sessionId, "REGISTRATION_CLOSED");
    await expect(setStatus(clinic.sessionId, "COMPLETED")).rejects.toThrow("Masih ada nomor aktif");
    await change(pool, id, "NO_SHOW");
    await setStatus(clinic.sessionId, "COMPLETED");
    await expect(setStatus(clinic.sessionId, "OPEN")).rejects.toThrow("Status akhir sesi");
  });

  it("tetap mengizinkan konsultasi berjalan diselesaikan setelah sesi dibatalkan", async () => {
    const clinic = await createClinic(pool);
    const id = await book(clinic);
    await change(pool, id, "CHECK_IN", "CALL", "START");
    await setStatus(clinic.sessionId, "CANCELLED");
    await change(pool, id, "FINISH");
    expect(await getSession(pool, clinic.sessionId)).toMatchObject({ status: "CANCELLED", booked_count: 1 });
  });
});

describe("pembatalan", () => {
  it.each(["RECEPTIONIST", "CLINIC"])("oleh %s wajib beralasan", async (by) => {
    const clinic = await createClinic(pool);
    await book(clinic);
    const cancel = (reason: string | null) =>
      pool.query("UPDATE appointments SET cancelled_by = $2::cancelled_by, cancel_reason = $3 WHERE clinic_id = $1", [clinic.clinicId, by, reason]);
    await expect(cancel(null)).rejects.toMatchObject({ constraint: "appointments_cancel_check" });
    await expect(cancel("  ")).rejects.toMatchObject({ constraint: "appointments_cancel_check" });
    await cancel("Dokter berhalangan");
  });
});
