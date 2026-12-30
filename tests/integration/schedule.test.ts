import { afterAll, describe, expect, it } from "vitest";
import { createClinic, createPool, createUser, insert, type Clinic } from "../helpers/fixtures";

const pool = createPool();
afterAll(() => pool.end());

const addSession = (clinic: Clinic, row: Record<string, unknown>) =>
  insert(pool, "practice_sessions", {
    clinic_id: clinic.clinicId, doctor_id: clinic.doctorId, room_id: clinic.roomId,
    session_date: "2027-01-04", slot: "AFTERNOON", quota: 5,
    starts_at: "2027-01-04T13:00:00+07:00", ends_at: "2027-01-04T15:00:00+07:00", ...row,
  });

const addDoctor = async (clinic: Clinic) =>
  insert(pool, "doctors", {
    clinic_id: clinic.clinicId, user_id: await createUser(pool, clinic.clinicId, "DOCTOR"),
    specialization_id: clinic.specializationId, queue_letter: "B",
  });

describe("sesi praktik", () => {
  it("menolak jam dokter yang tumpang tindih, tetapi menerima yang bersambung", async () => {
    const clinic = await createClinic(pool); // 08.00 sampai 11.00
    const room = await insert(pool, "rooms", { clinic_id: clinic.clinicId, name: "Ruang 2" });
    await expect(addSession(clinic, { room_id: room, starts_at: "2027-01-04T10:59:00+07:00" })).rejects.toMatchObject({ constraint: "practice_sessions_doctor_overlap" });
    await addSession(clinic, { room_id: room, starts_at: "2027-01-04T11:00:00+07:00" });
  });

  it("menolak ruangan yang dipakai dua dokter, kecuali sesi pertamanya dibatalkan", async () => {
    const clinic = await createClinic(pool);
    const row = { doctor_id: await addDoctor(clinic), starts_at: "2027-01-04T09:00:00+07:00" };
    await expect(addSession(clinic, row)).rejects.toMatchObject({ constraint: "practice_sessions_room_overlap" });
    await pool.query("UPDATE practice_sessions SET status = 'CANCELLED' WHERE id = $1", [clinic.sessionId]);
    await addSession(clinic, row);
  });

  it("memakai tanggal WIB dan boleh melewati tengah malam", async () => {
    const clinic = await createClinic(pool);
    // Pukul 00.30 WIB tanggal 6 masih tanggal 5 menurut UTC.
    const early = { starts_at: "2027-01-05T17:30:00Z", ends_at: "2027-01-05T18:30:00Z" };
    await expect(addSession(clinic, { ...early, session_date: "2027-01-05" })).rejects.toMatchObject({ constraint: "practice_sessions_date_check" });
    await addSession(clinic, { ...early, session_date: "2027-01-06" });
    await addSession(clinic, {
      session_date: "2027-01-07", starts_at: "2027-01-07T23:00:00+07:00", ends_at: "2027-01-08T01:00:00+07:00",
    });
  });

  it("menolak sesi kedua untuk dokter, tanggal, dan sesi yang sama", async () => {
    const clinic = await createClinic(pool);
    await expect(addSession(clinic, { slot: "MORNING" })).rejects.toMatchObject({ code: "23505" });
  });
});

describe("jadwal mingguan", () => {
  it("menolak bentrok dokter dan ruangan pada hari yang sama", async () => {
    const clinic = await createClinic(pool);
    const room = await insert(pool, "rooms", { clinic_id: clinic.clinicId, name: "Ruang 2" });
    const doctor = await addDoctor(clinic);
    const add = (row: Record<string, unknown>) =>
      insert(pool, "doctor_schedules", {
        clinic_id: clinic.clinicId, doctor_id: clinic.doctorId, room_id: clinic.roomId,
        day_of_week: 1, slot: "MORNING", start_minute: 480, end_minute: 660, quota: 12, ...row,
      });
    await add({});
    await expect(add({ slot: "AFTERNOON", room_id: room, start_minute: 600, end_minute: 720 })).rejects.toMatchObject({ constraint: "doctor_schedules_doctor_overlap" });
    await expect(add({ doctor_id: doctor, start_minute: 600, end_minute: 720 })).rejects.toMatchObject({ constraint: "doctor_schedules_room_overlap" });
    await add({ doctor_id: doctor, start_minute: 660, end_minute: 720 });
    await add({ day_of_week: 2 });
  });
});
