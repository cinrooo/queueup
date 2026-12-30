import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { summarize } from "@/lib/rules/report";
import type { ReportFilter } from "@/lib/validation/report";
import { getDb } from "@/server/db";
import { getSessionTallies } from "@/server/queries/report";
import { addPastSessions } from "@/server/services/demo-history";
import { bookOnline, cancelAppointment, registerWalkIn } from "@/server/services/reservations";
import { voidStrike } from "@/server/services/strikes";
import { createPool, createUser, insert } from "../helpers/fixtures";
import { addSession, book, createScenario, putInto, type Scenario } from "../helpers/scenario";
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

const ALL = { from: "2020-01-01", to: "2099-12-31", doctorId: null, slot: null };
const move = (sessionId: string, date: string) =>
  pool.query(
    `UPDATE practice_sessions SET session_date = $2::date, slot = 'MORNING',
       starts_at = ($2::date + time '08:00') AT TIME ZONE 'Asia/Jakarta', ends_at = ($2::date + time '11:00') AT TIME ZONE 'Asia/Jakarta' WHERE id = $1`,
    [sessionId, date]);

/** Satu sesi dengan setiap kemungkinan hasil. */
async function mixedSession(): Promise<{ s: Scenario; ids: string[] }> {
  const s = await createScenario(pool, { patients: 7, quota: 10 });
  const ids: string[] = [];
  for (let i = 0; i < 7; i++) ids.push(await book(db, s, i));
  const walkIn = await db.$transaction((tx) => registerWalkIn(tx, s.actors.RECEPTIONIST, { sessionId: s.sessionId, patient: { name: "Tamu Fiktif", phone: "080000000009" } }));
  await db.$transaction((tx) => cancelAppointment(tx, s.patients[0]!.actor, { recordId: ids[0]! }));
  await db.$transaction((tx) => cancelAppointment(tx, s.actors.RECEPTIONIST, { recordId: ids[1]!, reason: "Pasien menelepon" }));
  for (const id of [ids[2]!, ids[3]!, walkIn.recordId]) await putInto(pool, id, "COMPLETED");
  for (const id of [ids[4]!, ids[5]!]) await putInto(pool, id, "NO_SHOW");
  await db.$transaction((tx) => voidStrike(tx, s.actors.ADMIN, { recordId: ids[5]!, reason: "Keliru" }));
  // Waktu tetap supaya rata-ratanya bisa dihitung tangan: tunggu 10 dan 20 menit, konsultasi 12 dan 18 menit.
  const times = async (id: string, wait: number, consult: number, skips = 0) =>
    pool.query(
      `UPDATE queue_records SET skip_count = $4, checked_in_at = timestamptz '2027-01-04 08:00+07', called_at = timestamptz '2027-01-04 08:00+07' + make_interval(mins => $2),
         started_at = timestamptz '2027-01-04 09:00+07', finished_at = timestamptz '2027-01-04 09:00+07' + make_interval(mins => $3) WHERE id = $1`,
      [id, wait, consult, skips]);
  await times(ids[2]!, 10, 12);
  await times(ids[3]!, 20, 18);
  await times(walkIn.recordId, 90, 30, 1); // Pernah dilewati: tidak ikut waktu tunggu.
  await move(s.sessionId, "2026-12-01");
  return { s, ids };
}

describe("angka laporan", () => {
  it("cocok dengan hitungan tangan", async () => {
    const { s } = await mixedSession();
    const [row, ...rest] = await getSessionTallies(db, s.actors.ADMIN, { ...ALL, from: "2026-12-01", to: "2026-12-01" });
    expect(rest).toHaveLength(0);
    expect(row).toMatchObject({
      numbers: 8, online: 7, walkIn: 1, completed: 3, noShow: 1, corrected: 1, cancelledByPatient: 1, cancelledByClinic: 1, active: 1,
      capacity: 10, booked: 4, waitMinutes: 30, waitCount: 2, consultMinutes: 60, consultCount: 3, started: true, date: "2026-12-01",
    });
    expect(summarize([row!])).toMatchObject({ noShowRate: 0.25, attendanceRate: 0.75, capacityRate: 0.4, averageWait: 15, averageConsult: 20 });
  });

  it("jumlahnya selalu sama dengan data mentah, di semua sesi", async () => {
    const { s } = await mixedSession();
    for (let i = 0; i < 3; i++) {
      const sessionId = await addSession(pool, s, { startsIn: 400 + 90 * i });
      await book(db, s, 6, sessionId);
    }
    const total = summarize(await getSessionTallies(db, s.actors.ADMIN, ALL));
    const { rows: [raw] } = await pool.query(
      `SELECT (SELECT count(*)::int FROM queue_records WHERE clinic_id = $1) AS numbers,
              (SELECT count(*)::int FROM practice_sessions WHERE clinic_id = $1) AS sessions,
              (SELECT count(*)::int FROM queue_records WHERE clinic_id = $1 AND status = 'COMPLETED') AS completed,
              (SELECT count(*)::int FROM queue_records WHERE clinic_id = $1 AND status = 'CANCELLED') AS cancelled,
              (SELECT count(*)::int FROM queue_records WHERE clinic_id = $1 AND status = 'NO_SHOW') AS no_show,
              (SELECT count(*)::int FROM queue_records WHERE clinic_id = $1 AND status IN ('WAITING','CALLED','IN_CONSULTATION')) AS active`, [s.clinicId]);
    expect(total).toMatchObject({ numbers: raw.numbers, sessions: raw.sessions, completed: raw.completed, cancelled: raw.cancelled, active: raw.active });
    expect(total.noShow + total.corrected).toBe(raw.no_show);
    expect(total.completed + total.cancelled + total.noShow + total.corrected + total.active).toBe(total.numbers);
    expect(total.online + total.walkIn).toBe(total.numbers);
  });
});

describe("filter dan izin laporan", () => {
  it("tanggal, dokter, dan sesi menyaring dengan benar, termasuk batas harinya", async () => {
    const { s } = await mixedSession();
    const ids = async (over: Partial<ReportFilter>) =>
      (await getSessionTallies(db, s.actors.ADMIN, { ...ALL, ...over })).map((row) => row.sessionId);
    expect(await ids({ from: "2026-12-01", to: "2026-12-01" })).toEqual([s.sessionId]);
    expect(await ids({ from: "2026-12-02", to: "2026-12-05" })).toEqual([]);
    expect(await ids({ from: "2026-12-01", to: "2026-12-01", slot: "EVENING" })).toEqual([]);
    expect(await ids({ from: "2026-12-01", to: "2026-12-01", slot: "MORNING" })).toEqual([s.sessionId]);
    expect(await ids({ from: "2026-12-01", to: "2026-12-01", doctorId: s.doctorId })).toEqual([s.sessionId]);
    expect(await ids({ doctorId: crypto.randomUUID() })).toEqual([]);
  });

  it("dokter hanya melihat sesinya sendiri, juga saat meminta dokter lain", async () => {
    const s = await createScenario(pool);
    const userId = await createUser(pool, s.clinicId, "DOCTOR");
    const otherDoctor = await insert(pool, "doctors", { clinic_id: s.clinicId, user_id: userId, specialization_id: s.specializationId, queue_letter: "B" });
    const roomId = await insert(pool, "rooms", { clinic_id: s.clinicId, name: "Ruang 2" });
    const theirs = await addSession(pool, { clinicId: s.clinicId, doctorId: otherDoctor, roomId });
    const mine = await getSessionTallies(db, s.actors.DOCTOR, ALL);
    expect(mine.length).toBeGreaterThan(0);
    expect(new Set(mine.map((row) => row.doctorId))).toEqual(new Set([s.doctorId]));
    expect(await getSessionTallies(db, s.actors.DOCTOR, { ...ALL, doctorId: otherDoctor })).toEqual([]);
    expect((await getSessionTallies(db, s.actors.ADMIN, ALL)).map((row) => row.sessionId)).toContain(theirs);
  });

  it("pasien dan resepsionis ditolak, klinik lain tidak pernah tercampur", async () => {
    const [s, other] = [await createScenario(pool), await createScenario(pool)];
    await db.$transaction((tx) => bookOnline(tx, other.patients[0]!.actor, { sessionId: other.sessionId }));
    for (const role of ["PATIENT", "RECEPTIONIST"] as const) {
      await expect(getSessionTallies(db, s.actors[role], ALL)).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(summarize(await getSessionTallies(db, s.actors.ADMIN, ALL)).numbers).toBe(0);
    expect(await getSessionTallies(db, s.actors.ADMIN, { ...ALL, doctorId: other.doctorId })).toEqual([]);
  });
});

describe("riwayat fiktif untuk demo", () => {
  it("lengkap, konsisten, dan tidak memblokir siapa pun", async () => {
    const s = await createScenario(pool);
    await insert(pool, "doctor_schedules", { clinic_id: s.clinicId, doctor_id: s.doctorId, room_id: s.roomId, day_of_week: 1, slot: "MORNING", start_minute: 480, end_minute: 660, quota: 12 });
    await db.$transaction((tx) => addPastSessions(tx, { clinicId: s.clinicId, days: 30, patients: 40 }));
    const rows = (await getSessionTallies(db, s.actors.ADMIN, ALL)).filter((row) => row.status === "COMPLETED");
    const total = summarize(rows);
    expect(rows.length).toBeGreaterThanOrEqual(25);
    expect(total.active).toBe(0);
    expect(Math.min(total.completed, total.noShow, total.cancelledByPatient, total.cancelledByClinic, total.averageWait!)).toBeGreaterThan(0);
    const { rows: worst } = await pool.query("SELECT count(*)::int AS n FROM queue_records WHERE clinic_id = $1 AND status = 'NO_SHOW' GROUP BY patient_id ORDER BY 1 DESC LIMIT 1", [s.clinicId]);
    expect(worst[0].n).toBeLessThan(3);
    const { rows: wrong } = await pool.query(
      `SELECT 1 FROM practice_sessions s WHERE clinic_id = $1 AND booked_count <> (SELECT count(*) FROM queue_records q WHERE q.practice_session_id = s.id AND q.status NOT IN ('CANCELLED', 'NO_SHOW'))`, [s.clinicId]);
    expect(wrong).toHaveLength(0);
  });
});
