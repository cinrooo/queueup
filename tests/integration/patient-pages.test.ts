import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { getDb } from "@/server/db";
import { getBoard } from "@/server/queries/board";
import { getBookingBlock, getHistory, getPatientHome, listSessions } from "@/server/queries/patient";
import { createPool, insert } from "../helpers/fixtures";
import { addSession, book, createScenario, putInto, setSession, shiftSession } from "../helpers/scenario";
import { getTestDatabaseUrl } from "../helpers/test-database-url";

const pool = createPool();
let db: PrismaClient;
beforeAll(() => {
  vi.stubEnv("DATABASE_URL", getTestDatabaseUrl());
  db = getDb();
});
afterAll(async () => {
  await db.$disconnect();
  await pool.end();
  vi.unstubAllEnvs();
});

describe("dashboard pasien", () => {
  it("menghitung posisi dan perkiraan hanya dari pasien yang hadir", async () => {
    const s = await createScenario(pool, { patients: 6 });
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) ids.push(await book(db, s, i));
    await shiftSession(pool, s.sessionId, -190);
    await putInto(pool, ids[0]!, "IN_CONSULTATION");
    await putInto(pool, ids[1]!, "CALLED");
    await putInto(pool, ids[2]!, "PRESENT");
    // Nomor 4 belum datang dan nomor 6 di belakang, jadi keduanya tidak dihitung.
    await putInto(pool, ids[5]!, "PRESENT");
    const home = await getPatientHome(db, s.patients[4]!.actor);
    expect(home.tickets).toHaveLength(1);
    expect(home.tickets[0]).toMatchObject({ number: "A-005", ahead: 3, estimate: 45, currentNumber: "A-002", canCancel: false });
  });

  it("memakai rata-rata nyata setelah dokter punya 5 konsultasi", async () => {
    const s = await createScenario(pool, { patients: 7 });
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) ids.push(await book(db, s, i));
    await shiftSession(pool, s.sessionId, -190);
    await putInto(pool, ids[5]!, "PRESENT");
    const estimate = async () => (await getPatientHome(db, s.patients[6]!.actor)).tickets[0]!.estimate;
    for (let i = 0; i < 5; i++) {
      expect(await estimate()).toBe(15);
      await putInto(pool, ids[i]!, "COMPLETED");
      await pool.query("UPDATE queue_records SET started_at = finished_at - interval '8 minutes' WHERE id = $1", [ids[i]]);
    }
    expect(await estimate()).toBe(8);
  });

  it("menutup tombol batal tepat di batas 2 jam", async () => {
    const s = await createScenario(pool, { startsIn: 121 });
    await book(db, s);
    const canCancel = async () => (await getPatientHome(db, s.actors.PATIENT)).tickets[0]!.canCancel;
    expect(await canCancel()).toBe(true);
    await shiftSession(pool, s.sessionId, -2);
    expect(await canCancel()).toBe(false);
  });

  it("hanya memuat data pasien itu sendiri", async () => {
    const s = await createScenario(pool, { patients: 2 });
    await book(db, s, 0);
    await putInto(pool, await book(db, s, 0, await addSession(pool, s, { startsIn: 300 })), "NO_SHOW");
    const other = s.patients[1]!.actor;
    expect(await getPatientHome(db, other)).toMatchObject({ tickets: [], notifications: [] });
    expect(await getHistory(db, other)).toEqual([]);
    for (const role of ["DOCTOR", "RECEPTIONIST", "ADMIN"] as const) {
      await expect(getHistory(db, s.actors[role])).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });
});

describe("daftar sesi", () => {
  it("menjelaskan kenapa sebuah sesi tidak bisa dipilih", async () => {
    const s = await createScenario(pool, { startsIn: 30, duration: 5 });
    const [full, closed, mine] = [
      await addSession(pool, s, { startsIn: 24 * 60, quota: 1 }),
      await addSession(pool, s, { startsIn: 2 * 24 * 60 }),
      await addSession(pool, s, { startsIn: 3 * 24 * 60 }),
    ];
    const far = await addSession(pool, s, { startsIn: 9 * 24 * 60 });
    const past = await addSession(pool, s, { startsIn: -300, duration: 10 });
    const rival = await createScenario(pool);
    await book(db, s, 0, full);
    await setSession(pool, closed, "REGISTRATION_CLOSED");
    await book(db, s, 0, mine);

    const { sessions } = await listSessions(db, s.actors.PATIENT);
    const byId = new Map(sessions.map((session) => [session.id, session]));
    expect(byId.get(s.sessionId)?.problem).toBe("BOOKING_CLOSED");
    expect(byId.get(full)).toMatchObject({ problem: "SESSION_FULL", myNumber: "A-001", seatsLeft: 0 });
    expect(byId.get(closed)?.problem).toBe("SESSION_NOT_OPEN");
    expect(byId.get(mine)).toMatchObject({ problem: null, myNumber: "A-001" });
    expect(byId.has(far)).toBe(false);
    expect(byId.has(past)).toBe(false);
    expect((await listSessions(db, s.actors.PATIENT, rival.sessionId)).sessions).toEqual([]);
  });

  it("memberi tahu bila waktunya bertabrakan dengan nomor di dokter lain", async () => {
    const s = await createScenario(pool);
    const userId = await insert(pool, "users", { clinic_id: s.clinicId, name: "dr. Kedua", email: `${crypto.randomUUID()}@contoh.test`, role: "DOCTOR" });
    const doctorId = await insert(pool, "doctors", { clinic_id: s.clinicId, user_id: userId, specialization_id: s.specializationId, queue_letter: "B" });
    const roomId = await insert(pool, "rooms", { clinic_id: s.clinicId, name: "Ruang 2" });
    const second = await addSession(pool, { clinicId: s.clinicId, doctorId, roomId }, { startsIn: 200 });
    await book(db, s);
    const { sessions } = await listSessions(db, s.actors.PATIENT, second);
    expect(sessions[0]).toMatchObject({ overlapsWith: "Orang Fiktif", problem: null });
    // Hanya peringatan. Reservasinya tetap diterima.
    await book(db, s, 0, second);
  });

  it("mengenali blokir yang masih berjalan", async () => {
    const s = await createScenario(pool);
    expect(await getBookingBlock(db, s.actors.PATIENT)).toBeNull();
    await pool.query("UPDATE patient_profiles SET online_blocked_until = now() + interval '1 day' WHERE clinic_id = $1", [s.clinicId]);
    expect(await getBookingBlock(db, s.actors.PATIENT)).toBeInstanceOf(Date);
    await pool.query("UPDATE patient_profiles SET online_blocked_until = now() WHERE clinic_id = $1", [s.clinicId]);
    expect(await getBookingBlock(db, s.actors.PATIENT)).toBeNull();
  });
});

describe("papan loket", () => {
  it("dokter hanya melihat sesinya sendiri, dan pasien ditolak", async () => {
    const s = await createScenario(pool, { startsIn: 61, duration: 5 });
    await book(db, s);
    await shiftSession(pool, s.sessionId, -62);
    expect((await getBoard(db, s.actors.RECEPTIONIST)).sessions).toHaveLength(1);
    expect((await getBoard(db, s.actors.DOCTOR)).sessions[0]?.records).toHaveLength(1);
    const otherDoctor = { ...s.actors.DOCTOR, userId: s.receptionistId };
    expect((await getBoard(db, otherDoctor)).sessions).toEqual([]);
    await expect(getBoard(db, s.actors.PATIENT)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(JSON.stringify(await getBoard(db, s.actors.RECEPTIONIST))).not.toContain("080000000000");
  });
});
