import { afterAll, describe, expect, it } from "vitest";
import {
  BOOKING_STEPS, change, countRows, createClinic, createPatient, createPool, getSession, inTransaction,
  rawBooking, takeNumber,
} from "../helpers/fixtures";

const pool = createPool(50);
afterAll(() => pool.end());

/** Membuka semua koneksi dan transaksi lebih dulu, lalu melepas semuanya sekaligus. */
async function together<T>(jobs: ((client: import("pg").PoolClient) => Promise<T>)[]) {
  let ready = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  return Promise.allSettled(
    jobs.map((job) =>
      inTransaction(pool, async (client) => {
        if (++ready === jobs.length) release();
        await gate;
        return job(client);
      }),
    ),
  );
}

const range = (length: number) => Array.from({ length }, (_, index) => index + 1);

describe("nomor antrean saat permintaan bersamaan", () => {
  it("memberi 50 nomor berbeda untuk 50 permintaan serentak", async () => {
    const clinic = await createClinic(pool, { quota: 50, patients: 50 });
    const results = await together(clinic.patients.map((patient) => (client) => rawBooking(client, clinic, patient)));

    const numbers = results.map((result) => (result.status === "fulfilled" ? result.value?.number : result.reason));
    expect(numbers.toSorted((a, b) => a - b)).toEqual(range(50));
    expect(await getSession(pool, clinic.sessionId)).toMatchObject({ booked_count: 50, last_number: 50, actual_count: 50 });
    expect(await countRows(pool, clinic.clinicId)).toEqual({
      appointments: 50, queue_records: 50, notifications: 50, activity_logs: 50,
    });
  });

  it("hanya menerima 12 dari 50 permintaan serentak bila kuotanya 12", async () => {
    const clinic = await createClinic(pool, { quota: 12, patients: 50 });
    const results = await together(clinic.patients.map((patient) => (client) => rawBooking(client, clinic, patient)));

    expect(results.filter((result) => result.status === "rejected")).toEqual([]);
    const numbers = results.flatMap((result) => (result.status === "fulfilled" && result.value ? [result.value.number] : []));
    expect(numbers.toSorted((a, b) => a - b)).toEqual(range(12));
    expect(await getSession(pool, clinic.sessionId)).toMatchObject({ booked_count: 12, last_number: 12, actual_count: 12 });
    expect((await countRows(pool, clinic.clinicId)).activity_logs).toBe(12);
  });

  it("tetap rapi saat sebagian permintaan serentak gagal di tengah jalan", async () => {
    const clinic = await createClinic(pool, { quota: 50, patients: 50 });
    const results = await together(
      clinic.patients.map((patient, index) => (client) =>
        rawBooking(client, clinic, patient, index % 2 ? BOOKING_STEPS[index % BOOKING_STEPS.length] : undefined)),
    );

    expect(results.filter((result) => result.status === "rejected")).toHaveLength(25);
    const { rows } = await pool.query(
      "SELECT number FROM queue_records WHERE practice_session_id = $1 ORDER BY number", [clinic.sessionId]);
    expect(rows.map((row) => row.number)).toEqual(range(25));
    expect(await getSession(pool, clinic.sessionId)).toMatchObject({ booked_count: 25, last_number: 25, actual_count: 25 });
    expect(await countRows(pool, clinic.clinicId)).toEqual({
      appointments: 25, queue_records: 25, notifications: 25, activity_logs: 25,
    });
  });

  it("memberi pasien yang sama satu nomor walau meminta 10 kali serentak", async () => {
    const clinic = await createClinic(pool);
    const patient = clinic.patients[0]!;
    const results = await together(range(10).map(() => (client) => rawBooking(client, clinic, patient)));

    const rejected = results.flatMap((result) => (result.status === "rejected" ? [result.reason.constraint] : []));
    expect(rejected).toEqual(Array(9).fill("queue_records_one_active_per_patient"));
    expect(await getSession(pool, clinic.sessionId)).toMatchObject({ booked_count: 1, last_number: 1 });
  });

  it("hanya mengizinkan satu dari dua panggilan serentak", async () => {
    const clinic = await createClinic(pool, { patients: 2 });
    const queue = [];
    for (const patient of clinic.patients) {
      const booking = await inTransaction(pool, (client) => rawBooking(client, clinic, patient));
      await change(pool, booking!.id, "CHECK_IN");
      queue.push(booking!.id);
    }
    const results = await together(queue.map((id) => (client) => change(client, id, "CALL")));
    expect(results.map((result) => result.status).toSorted()).toEqual(["fulfilled", "rejected"]);
  });
});

describe("transaksi yang gagal", () => {
  it.each(BOOKING_STEPS)("tidak meninggalkan apa pun bila gagal setelah %s", async (step) => {
    const clinic = await createClinic(pool);
    await expect(inTransaction(pool, (client) => rawBooking(client, clinic, clinic.patients[0]!, step))).rejects.toThrow("sengaja gagal");
    expect(await getSession(pool, clinic.sessionId)).toMatchObject({ booked_count: 0, last_number: 0 });
    expect(await countRows(pool, clinic.clinicId)).toEqual({
      appointments: 0, queue_records: 0, notifications: 0, activity_logs: 0,
    });
  });
});

describe("aturan nomor", () => {
  it("tidak memakai ulang nomor yang dibatalkan", async () => {
    const clinic = await createClinic(pool, { patients: 2 });
    const first = await inTransaction(pool, (client) => rawBooking(client, clinic, clinic.patients[0]!));
    await change(pool, first!.id, "CANCEL");
    const second = await inTransaction(pool, (client) => rawBooking(client, clinic, clinic.patients[1]!));
    expect([first!.number, second!.number]).toEqual([1, 2]);
  });

  it("menolak nomor yang tidak diambil dari sesi", async () => {
    const clinic = await createClinic(pool);
    const patient = clinic.patients[0]!;
    const appointment = await pool.query(
      `INSERT INTO appointments (clinic_id, patient_id, practice_session_id, source, created_by_id)
       VALUES ($1, $2, $3, 'ONLINE', $4) RETURNING id`,
      [clinic.clinicId, patient.id, clinic.sessionId, patient.userId]);
    await expect(pool.query(
      `INSERT INTO queue_records (clinic_id, appointment_id, practice_session_id, patient_id, number)
       VALUES ($1, $2, $3, $4, 7)`,
      [clinic.clinicId, appointment.rows[0].id, clinic.sessionId, patient.id])).rejects.toThrow("harus diambil dari sesi");
  });

  it("menolak nomor terakhir yang diturunkan dan identitas nomor yang diubah", async () => {
    const clinic = await createClinic(pool);
    const booking = await inTransaction(pool, (client) => rawBooking(client, clinic, clinic.patients[0]!));
    await expect(pool.query("UPDATE practice_sessions SET last_number = 0 WHERE id = $1", [clinic.sessionId])).rejects.toThrow("tidak bisa turun");
    await expect(pool.query("UPDATE queue_records SET number = 5 WHERE id = $1", [booking!.id])).rejects.toThrow("Identitas");
    const other = await createPatient(pool, clinic.clinicId);
    await expect(pool.query("UPDATE queue_records SET patient_id = $2 WHERE id = $1", [booking!.id, other.id])).rejects.toThrow("Identitas");
  });

  it("tidak memberi nomor bila sesi penuh atau tidak lagi buka", async () => {
    const clinic = await createClinic(pool, { quota: 1, patients: 2 });
    await inTransaction(pool, (client) => rawBooking(client, clinic, clinic.patients[0]!));
    expect(await takeNumber(pool, clinic.sessionId)).toBeNull();
    await pool.query("UPDATE practice_sessions SET extra_quota = 1, status = 'REGISTRATION_CLOSED' WHERE id = $1", [clinic.sessionId]);
    expect(await takeNumber(pool, clinic.sessionId)).toBeNull();
  });
});
