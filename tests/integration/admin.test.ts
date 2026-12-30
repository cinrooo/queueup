import { verifyPassword } from "better-auth/crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient, UserRole } from "@/generated/prisma/client";
import { DOCTOR_PHOTOS } from "@/lib/photos";
import { shiftDate, wibDate } from "@/lib/rules/time";
import { getDb } from "@/server/db";
import type { Actor } from "@/server/policies/authorize";
import { getClinicSetup, listAccounts, listActivity, listDoctors, listSchedules, listStrikes } from "@/server/queries/admin";
import { deleteNamed, saveHours, saveNamed, saveService } from "@/server/services/clinic-data";
import { createDoctor, setDoctorActive, updateDoctor } from "@/server/services/doctors";
import type { Tx } from "@/server/services/locks";
import { markNoShow } from "@/server/services/queue";
import { bookOnline, registerWalkIn } from "@/server/services/reservations";
import { createSchedule, deleteSchedule, updateSchedule } from "@/server/services/schedules";
import { ensureUpcomingSessions, setCapacity } from "@/server/services/sessions";
import { changeStaffRole, createStaff, resetPassword, setAccountActive } from "@/server/services/staff";
import { voidStrike } from "@/server/services/strikes";
import { createPool, createUser, insert } from "../helpers/fixtures";
import { addSession, book, createScenario, getRecord, putInto, shiftSession, snapshot, type Scenario } from "../helpers/scenario";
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

const run = <I, R>(service: (tx: Tx, actor: Actor, input: I) => Promise<R>, actor: Actor, input: I) =>
  db.$transaction((tx) => service(tx, actor, input));
const code = (promise: Promise<unknown>) => promise.then(() => "OK", (e: { code?: string }) => e.code ?? String(e));
const email = () => `${crypto.randomUUID()}@contoh.test`;
const PASSWORD = "sandi-fiktif-123";

/** Hari lain dalam minggu ini, supaya jadwalnya selalu menghasilkan sesi yang belum mulai. */
async function dayFromNow(days: number) {
  const { rows } = await pool.query("SELECT clock_timestamp() AS now");
  const date = shiftDate(wibDate(rows[0].now), days);
  return { date, dayOfWeek: new Date(`${date}T00:00:00Z`).getUTCDay() || 7 };
}
const sessionsOn = async (doctorId: string, date: string) =>
  (await pool.query("SELECT * FROM practice_sessions WHERE doctor_id = $1 AND session_date = $2::date ORDER BY starts_at", [doctorId, date])).rows;
const morning = (s: Scenario, dayOfWeek: number) =>
  ({ doctorId: s.doctorId, roomId: s.roomId, dayOfWeek, slot: "MORNING" as const, startMinute: 480, endMinute: 660, quota: 5 });

/** Setiap tindakan admin, dengan isian yang sah untuk klinik s. */
async function everyAction(s: Scenario): Promise<[string, (tx: Tx, actor: Actor) => Promise<unknown>][]> {
  const { dayOfWeek } = await dayFromNow(3);
  const scheduleId = await insert(pool, "doctor_schedules", {
    clinic_id: s.clinicId, doctor_id: s.doctorId, room_id: s.roomId, day_of_week: dayOfWeek, slot: "EVENING", start_minute: 1080, end_minute: 1200, quota: 5,
  });
  const recordId = await book(db, s);
  await putInto(pool, recordId, "NO_SHOW");
  const profile = { name: "dr. Baru", specializationId: s.specializationId, queueLetter: "C", consultMinutes: 15, photo: null };
  return [
    ["tambah dokter", (tx, a) => createDoctor(tx, a, { ...profile, email: email(), password: PASSWORD })],
    ["ubah dokter", (tx, a) => updateDoctor(tx, a, { ...profile, queueLetter: "A", doctorId: s.doctorId })],
    ["nonaktifkan dokter", (tx, a) => setDoctorActive(tx, a, { doctorId: s.doctorId, active: false })],
    ["tambah jadwal", (tx, a) => createSchedule(tx, a, morning(s, dayOfWeek))],
    ["ubah jadwal", (tx, a) => updateSchedule(tx, a, { scheduleId, roomId: s.roomId, startMinute: 1090, endMinute: 1200, quota: 6 })],
    ["hapus jadwal", (tx, a) => deleteSchedule(tx, a, { scheduleId })],
    ["tambah staf", (tx, a) => createStaff(tx, a, { name: "Staf", email: email(), password: PASSWORD, role: "RECEPTIONIST", position: "Resepsionis" })],
    ["ganti peran", (tx, a) => changeStaffRole(tx, a, { userId: s.receptionistId, role: "ADMIN" })],
    ["nonaktifkan akun", (tx, a) => setAccountActive(tx, a, { userId: s.receptionistId, active: false })],
    ["ganti kata sandi", async (tx, a) => {
      await pool.query("INSERT INTO auth_accounts (user_id, account_id, provider_id, password) VALUES ($1::uuid, $1::text, 'credential', 'lama') ON CONFLICT DO NOTHING", [s.receptionistId]);
      return resetPassword(tx, a, { userId: s.receptionistId, password: PASSWORD });
    }],
    ["ruangan", (tx, a) => saveNamed(tx, a, { kind: "room", id: s.roomId, name: "Ruang Baru" })],
    ["hapus ruangan", async (tx, a) => {
      const id = await insert(pool, "rooms", { clinic_id: s.clinicId, name: `Ruang ${crypto.randomUUID()}` });
      return deleteNamed(tx, a, { kind: "room", id });
    }],
    ["layanan", (tx, a) => saveService(tx, a, { id: null, name: "Layanan", description: null, isActive: true })],
    ["jam buka", (tx, a) => saveHours(tx, a, { hours: [{ dayOfWeek: 1, openMinute: 480, closeMinute: 1020 }] })],
    ["atur kuota", (tx, a) => setCapacity(tx, a, { sessionId: s.sessionId, capacity: 20, reason: "Uji", expectedCapacity: 12 })],
    ["koreksi ketidakhadiran", (tx, a) => voidStrike(tx, a, { recordId, reason: "Uji" })],
  ];
}
const ROLES: UserRole[] = ["PATIENT", "DOCTOR", "RECEPTIONIST"];

describe("izin dan isolasi tindakan admin", () => {
  it("peran selain admin selalu ditolak, dan tidak ada yang berubah", async () => {
    const s = await createScenario(pool);
    const actions = await everyAction(s);
    const before = JSON.stringify(await snapshot(pool, s.clinicId));
    for (const [name, work] of actions) {
      for (const role of ROLES) expect(await code(db.$transaction((tx) => work(tx, s.actors[role]))), `${name} oleh ${role}`).toBe("FORBIDDEN");
    }
    expect(JSON.stringify(await snapshot(pool, s.clinicId))).toBe(before);
  });

  it("admin klinik lain tidak menemukan apa pun", async () => {
    const [s, other] = [await createScenario(pool), await createScenario(pool)];
    const withTarget = (await everyAction(s)).filter(([name]) => !["tambah staf", "layanan", "jam buka"].includes(name));
    const before = JSON.stringify(await snapshot(pool, s.clinicId));
    for (const [name, work] of withTarget) expect(await code(db.$transaction((tx) => work(tx, other.actors.ADMIN))), name).toBe("NOT_FOUND");
    expect(JSON.stringify(await snapshot(pool, s.clinicId))).toBe(before);
  });

  it("admin sendiri berhasil dan setiap tindakannya tercatat tepat sekali", async () => {
    const skip = new Set(["nonaktifkan dokter", "nonaktifkan akun", "tambah jadwal"]); // Mengubah syarat tindakan lain; diuji terpisah.
    const s = await createScenario(pool);
    for (const [name, work] of await everyAction(s)) {
      if (skip.has(name)) continue;
      const count = () => db.activityLog.count({ where: { clinicId: s.clinicId, actorUserId: s.actors.ADMIN.userId } });
      const before = await count();
      expect(await code(db.$transaction((tx) => work(tx, s.actors.ADMIN))), name).toBe("OK");
      expect(await count(), name).toBe(before + 1);
    }
  });

  it("halaman pengelolaan tertutup untuk peran lain dan tidak memuat klinik lain", async () => {
    const [s, other] = [await createScenario(pool), await createScenario(pool)];
    const range = { from: "2020-01-01", to: "2099-12-31", group: null, page: 1 };
    const reads: [string, (actor: Actor) => Promise<unknown>][] = [
      ["dokter", (a) => listDoctors(db, a)], ["data klinik", (a) => getClinicSetup(db, a)], ["jadwal", (a) => listSchedules(db, a)],
      ["akun", (a) => listAccounts(db, a, { search: "", role: null, page: 1 })], ["ketidakhadiran", (a) => listStrikes(db, a, { page: 1 })],
      ["catatan", (a) => listActivity(db, a, range)],
    ];
    for (const [name, read] of reads) for (const role of ROLES) expect(await code(read(s.actors[role])), `${name} oleh ${role}`).toBe("FORBIDDEN");
    await everyAction(other); // Mengisi jadwal, ketidakhadiran, dan catatan di klinik lain.
    const theirs = [other.doctorId, other.roomId, other.receptionistId, other.doctorUserId, other.specializationId];
    for (const table of ["doctor_schedules", "queue_records", "activity_logs", "users"]) {
      const { rows } = await pool.query(`SELECT id FROM ${table} WHERE clinic_id = $1`, [other.clinicId]);
      expect(rows.length, table).toBeGreaterThan(0);
      theirs.push(...rows.map((row) => row.id));
    }
    for (const [name, read] of reads) {
      const text = JSON.stringify(await read(s.actors.ADMIN));
      for (const id of theirs) expect(text, name).not.toContain(id);
    }
  });

  it("pengelolaan akun dimatikan di klinik demo", async () => {
    const s = await createScenario(pool, { clinic: { demo_expires_at: new Date(Date.now() + 3_600_000), demo_last_active_at: new Date() } });
    const locked = ["tambah dokter", "nonaktifkan dokter", "tambah staf", "ganti peran", "nonaktifkan akun", "ganti kata sandi"];
    for (const [name, work] of await everyAction(s)) {
      if (locked.includes(name)) expect(await code(db.$transaction((tx) => work(tx, s.actors.ADMIN))), name).toBe("DEMO_LOCKED");
    }
  });
});

describe("dokter", () => {
  const profile = (s: Scenario) => ({ name: "dr. Baru Fiktif", specializationId: s.specializationId, queueLetter: "B", consultMinutes: 20, photo: DOCTOR_PHOTOS[0].value });

  it("dibuat dengan akun yang bisa masuk dan foto dari daftar", async () => {
    const s = await createScenario(pool);
    const address = email();
    await run(createDoctor, s.actors.ADMIN, { ...profile(s), email: address, password: PASSWORD });
    const user = await db.user.findUniqueOrThrow({ where: { email: address }, include: { authAccounts: true, doctor: true } });
    expect(user).toMatchObject({ role: "DOCTOR", clinicId: s.clinicId, image: DOCTOR_PHOTOS[0].value, doctor: { queueLetter: "B" } });
    expect(await verifyPassword({ hash: user.authAccounts[0]!.password!, password: PASSWORD })).toBe(true);
  });

  it("huruf atau email ganda ditolak tanpa sisa akun", async () => {
    const s = await createScenario(pool);
    const address = email();
    expect(await code(run(createDoctor, s.actors.ADMIN, { ...profile(s), queueLetter: "A", email: address, password: PASSWORD }))).toBe("LETTER_TAKEN");
    expect(await db.user.count({ where: { email: address } })).toBe(0);
    await run(createDoctor, s.actors.ADMIN, { ...profile(s), email: address, password: PASSWORD });
    expect(await code(run(createDoctor, s.actors.ADMIN, { ...profile(s), queueLetter: "C", email: address, password: PASSWORD }))).toBe("EMAIL_TAKEN");
  });

  it("foto di luar daftar ditolak layanannya juga", async () => {
    const s = await createScenario(pool);
    await expect(run(updateDoctor, s.actors.ADMIN, { ...profile(s), queueLetter: "A", doctorId: s.doctorId, photo: "https://jahat.test/a.png" })).rejects.toThrow("Foto tidak dikenal");
  });

  it("huruf antrean terkunci setelah nomor pertama terbit", async () => {
    const s = await createScenario(pool);
    await book(db, s);
    expect(await code(run(updateDoctor, s.actors.ADMIN, { ...profile(s), queueLetter: "Z", doctorId: s.doctorId }))).toBe("LETTER_IN_USE");
    expect(await code(run(updateDoctor, s.actors.ADMIN, { ...profile(s), queueLetter: "A", doctorId: s.doctorId }))).toBe("OK");
  });

  it("tidak bisa dinonaktifkan selama masih punya nomor aktif", async () => {
    const s = await createScenario(pool);
    const recordId = await book(db, s);
    expect(await code(run(setDoctorActive, s.actors.ADMIN, { doctorId: s.doctorId, active: false }))).toBe("DOCTOR_BUSY");
    await putInto(pool, recordId, "CANCELLED");
    expect(await code(run(setDoctorActive, s.actors.ADMIN, { doctorId: s.doctorId, active: false }))).toBe("OK");
    // Sesi yang pernah menerbitkan nomor dibatalkan, bukan dihapus, supaya riwayatnya utuh.
    expect(await db.practiceSession.findUniqueOrThrow({ where: { id: s.sessionId } })).toMatchObject({ status: "CANCELLED" });
    expect(await getRecord(pool, recordId)).toBeTruthy();
  });

  it("penonaktifan menghapus sesi kosong, menutup login, dan bisa dipulihkan", async () => {
    const s = await createScenario(pool);
    const { date, dayOfWeek } = await dayFromNow(3);
    await run(createSchedule, s.actors.ADMIN, morning(s, dayOfWeek));
    await db.authSession.create({ data: { userId: s.doctorUserId, token: crypto.randomUUID(), expiresAt: new Date(Date.now() + 1e7) } });
    await run(setDoctorActive, s.actors.ADMIN, { doctorId: s.doctorId, active: false });
    expect(await sessionsOn(s.doctorId, date)).toHaveLength(0);
    expect(await db.authSession.count({ where: { userId: s.doctorUserId } })).toBe(0);
    expect((await db.user.findUniqueOrThrow({ where: { id: s.doctorUserId } })).isActive).toBe(false);
    await ensureUpcomingSessions(db, s.clinicId);
    expect(await sessionsOn(s.doctorId, date)).toHaveLength(0);
    await run(setDoctorActive, s.actors.ADMIN, { doctorId: s.doctorId, active: true });
    await ensureUpcomingSessions(db, s.clinicId);
    expect(await sessionsOn(s.doctorId, date)).toHaveLength(1);
  });

  it("penonaktifan dan reservasi serentak: tidak pernah ada nomor aktif di dokter nonaktif", async () => {
    for (let round = 0; round < 8; round++) {
      const s = await createScenario(pool);
      const results = await Promise.all([
        code(run(setDoctorActive, s.actors.ADMIN, { doctorId: s.doctorId, active: false })),
        code(run(bookOnline, s.patients[0]!.actor, { sessionId: s.sessionId })),
      ]);
      const doctor = await db.doctor.findUniqueOrThrow({ where: { id: s.doctorId } });
      const active = await db.queueRecord.count({ where: { clinicId: s.clinicId, status: "WAITING" } });
      expect([[false, 0], [true, 1]], results.join()).toContainEqual([doctor.isActive, active]);
    }
  });
});

describe("jadwal mingguan", () => {
  it("jadwal baru langsung membuat sesinya", async () => {
    const s = await createScenario(pool);
    const { date, dayOfWeek } = await dayFromNow(3);
    await run(createSchedule, s.actors.ADMIN, morning(s, dayOfWeek));
    expect(await sessionsOn(s.doctorId, date)).toMatchObject([{ quota: 5, slot: "MORNING", starts_at: new Date(`${date}T08:00:00+07:00`) }]);
  });

  it("perubahan hanya mengenai sesi yang belum punya reservasi", async () => {
    const s = await createScenario(pool);
    const [empty, filled] = [await dayFromNow(3), await dayFromNow(4)];
    await run(createSchedule, s.actors.ADMIN, morning(s, empty.dayOfWeek));
    await run(createSchedule, s.actors.ADMIN, morning(s, filled.dayOfWeek));
    const [target] = await sessionsOn(s.doctorId, filled.date);
    await book(db, s, 0, target.id);
    const schedules = await db.doctorSchedule.findMany({ where: { doctorId: s.doctorId } });
    const change = { roomId: s.roomId, startMinute: 540, endMinute: 720, quota: 9 };
    const kept = [];
    for (const day of [empty, filled]) {
      kept.push((await run(updateSchedule, s.actors.ADMIN, { ...change, scheduleId: schedules.find((row) => row.dayOfWeek === day.dayOfWeek)!.id })).kept);
    }
    expect(kept).toEqual([0, 1]);
    expect(await sessionsOn(s.doctorId, empty.date)).toMatchObject([{ quota: 9, starts_at: new Date(`${empty.date}T09:00:00+07:00`), ends_at: new Date(`${empty.date}T12:00:00+07:00`) }]);
    expect(await sessionsOn(s.doctorId, filled.date)).toMatchObject([{ quota: 5, starts_at: target.starts_at }]);
  });

  it("penghapusan menyisakan sesi yang terisi", async () => {
    const s = await createScenario(pool);
    const { date, dayOfWeek } = await dayFromNow(3);
    await run(createSchedule, s.actors.ADMIN, morning(s, dayOfWeek));
    const [target] = await sessionsOn(s.doctorId, date);
    await book(db, s, 0, target.id);
    const { id: scheduleId } = await db.doctorSchedule.findFirstOrThrow({ where: { doctorId: s.doctorId } });
    expect(await run(deleteSchedule, s.actors.ADMIN, { scheduleId })).toEqual({ kept: 1 });
    expect(await sessionsOn(s.doctorId, date)).toHaveLength(1);
  });

  it("bentrok ruangan, dokter, dan sesi ganda ditolak dengan alasannya", async () => {
    const s = await createScenario(pool);
    const { dayOfWeek } = await dayFromNow(3);
    await run(createSchedule, s.actors.ADMIN, morning(s, dayOfWeek));
    expect(await code(run(createSchedule, s.actors.ADMIN, { ...morning(s, dayOfWeek), startMinute: 700, endMinute: 800 }))).toBe("SLOT_TAKEN");
    expect(await code(run(createSchedule, s.actors.ADMIN, { ...morning(s, dayOfWeek), slot: "AFTERNOON", startMinute: 600 }))).toBe("SCHEDULE_CONFLICT");
    const doctorId = await run(createDoctor, s.actors.ADMIN, { name: "dr. Dua", specializationId: s.specializationId, queueLetter: "B", consultMinutes: 15, photo: null, email: email(), password: PASSWORD });
    expect(await code(run(createSchedule, s.actors.ADMIN, { ...morning(s, dayOfWeek), doctorId }))).toBe("SCHEDULE_CONFLICT");
  });

  it("perubahan jadwal dan pembuatan sesi serentak tidak meninggalkan sesi versi lama", async () => {
    for (let round = 0; round < 8; round++) {
      const s = await createScenario(pool);
      const { date, dayOfWeek } = await dayFromNow(3);
      const scheduleId = await insert(pool, "doctor_schedules", {
        clinic_id: s.clinicId, doctor_id: s.doctorId, room_id: s.roomId, day_of_week: dayOfWeek, slot: "MORNING", start_minute: 480, end_minute: 660, quota: 5,
      });
      await Promise.all([
        run(updateSchedule, s.actors.ADMIN, { scheduleId, roomId: s.roomId, startMinute: 540, endMinute: 720, quota: 9 }),
        ...[1, 2, 3].map(() => ensureUpcomingSessions(db, s.clinicId)),
      ]);
      await ensureUpcomingSessions(db, s.clinicId);
      expect(await sessionsOn(s.doctorId, date)).toMatchObject([{ quota: 9, starts_at: new Date(`${date}T09:00:00+07:00`) }]);
    }
  });
});

describe("kuota sesi", () => {
  it("tidak bisa turun di bawah yang terpakai, dan menyebut minimumnya", async () => {
    const s = await createScenario(pool, { patients: 3 });
    for (let i = 0; i < 3; i++) await book(db, s, i);
    const lower = (capacity: number, expectedCapacity = 12) => run(setCapacity, s.actors.ADMIN, { sessionId: s.sessionId, capacity, reason: "Uji", expectedCapacity });
    await expect(lower(2)).rejects.toMatchObject({ code: "QUOTA_TOO_LOW", details: { minimum: 3 } });
    await lower(3);
    expect(await db.practiceSession.findUniqueOrThrow({ where: { id: s.sessionId } })).toMatchObject({ quota: 3, extraQuota: 0, bookedCount: 3 });
    expect(await code(lower(9))).toBe("STATUS_CHANGED"); // Angka lama di layar.
  });

  it("penurunan kuota dan 10 reservasi serentak tidak pernah kelebihan", async () => {
    const s = await createScenario(pool, { patients: 10 });
    await Promise.all([
      code(run(setCapacity, s.actors.ADMIN, { sessionId: s.sessionId, capacity: 4, reason: "Uji", expectedCapacity: 12 })),
      ...s.patients.map((p) => code(run(bookOnline, p.actor, { sessionId: s.sessionId }))),
    ]);
    const session = await db.practiceSession.findUniqueOrThrow({ where: { id: s.sessionId } });
    expect(session.bookedCount).toBeLessThanOrEqual(session.quota + session.extraQuota);
    expect(await db.queueRecord.count({ where: { practiceSessionId: s.sessionId } })).toBe(session.bookedCount);
  });
});

describe("akun", () => {
  it("admin aktif terakhir tidak bisa turun peran atau dinonaktifkan", async () => {
    const s = await createScenario(pool);
    const { ADMIN } = s.actors;
    expect(await code(run(changeStaffRole, ADMIN, { userId: ADMIN.userId, role: "RECEPTIONIST" }))).toBe("LAST_ADMIN");
    expect(await code(run(setAccountActive, ADMIN, { userId: ADMIN.userId, active: false }))).toBe("LAST_ADMIN");
    // Admin yang nonaktif tidak dihitung sebagai pengganti.
    const spare = await createUser(pool, s.clinicId, "ADMIN");
    await run(setAccountActive, ADMIN, { userId: spare, active: false });
    expect(await code(run(changeStaffRole, ADMIN, { userId: ADMIN.userId, role: "RECEPTIONIST" }))).toBe("LAST_ADMIN");
  });

  it("dua admin yang saling menurunkan bersamaan selalu menyisakan satu", async () => {
    for (let round = 0; round < 8; round++) {
      const s = await createScenario(pool);
      const second: Actor = { ...s.actors.ADMIN, userId: await createUser(pool, s.clinicId, "ADMIN") };
      const results = await Promise.all([
        code(run(changeStaffRole, s.actors.ADMIN, { userId: second.userId, role: "RECEPTIONIST" })),
        code(run(changeStaffRole, second, { userId: s.actors.ADMIN.userId, role: "RECEPTIONIST" })),
      ]);
      expect(results.toSorted()).toEqual(["LAST_ADMIN", "OK"]);
      expect(await db.user.count({ where: { clinicId: s.clinicId, role: "ADMIN" } })).toBe(1);
    }
  });

  it("peran pasien dan dokter tidak bisa diganti", async () => {
    const s = await createScenario(pool);
    for (const userId of [s.doctorUserId, s.patients[0]!.userId]) {
      expect(await code(run(changeStaffRole, s.actors.ADMIN, { userId, role: "ADMIN" }))).toBe("WRONG_ACCOUNT_TYPE");
    }
    expect(await code(run(setAccountActive, s.actors.ADMIN, { userId: s.doctorUserId, active: false }))).toBe("WRONG_ACCOUNT_TYPE");
  });

  it("pasien dengan nomor aktif tidak bisa dinonaktifkan, dan yang nonaktif tidak bisa memesan", async () => {
    const s = await createScenario(pool);
    const patient = s.patients[0]!;
    const recordId = await book(db, s);
    expect(await code(run(setAccountActive, s.actors.ADMIN, { userId: patient.userId, active: false }))).toBe("PATIENT_HAS_NUMBERS");
    await putInto(pool, recordId, "CANCELLED");
    expect(await code(run(setAccountActive, s.actors.ADMIN, { userId: patient.userId, active: false }))).toBe("OK");
    expect(await code(run(bookOnline, patient.actor, { sessionId: s.sessionId }))).toBe("ACCOUNT_INACTIVE");
  });

  it("penonaktifan pasien dan reservasinya serentak: hanya salah satu yang berhasil", async () => {
    for (let round = 0; round < 8; round++) {
      const s = await createScenario(pool);
      const { userId, actor } = s.patients[0]!;
      const results = await Promise.all([
        code(run(setAccountActive, s.actors.ADMIN, { userId, active: false })),
        code(run(bookOnline, actor, { sessionId: s.sessionId })),
      ]);
      expect(results.filter((result) => result === "OK"), results.join()).toHaveLength(1);
    }
  });

  it("kata sandi baru berlaku, sesi lama keluar, dan tidak pernah masuk catatan", async () => {
    const s = await createScenario(pool);
    const userId = await run(createStaff, s.actors.ADMIN, { name: "Staf Fiktif", email: email(), password: "sandi-lama-123", role: "RECEPTIONIST", position: "Resepsionis" });
    await db.authSession.create({ data: { userId, token: crypto.randomUUID(), expiresAt: new Date(Date.now() + 1e7) } });
    await run(resetPassword, s.actors.ADMIN, { userId, password: PASSWORD });
    const account = await db.authAccount.findFirstOrThrow({ where: { userId } });
    expect(await verifyPassword({ hash: account.password!, password: PASSWORD })).toBe(true);
    expect(await verifyPassword({ hash: account.password!, password: "sandi-lama-123" })).toBe(false);
    expect(await db.authSession.count({ where: { userId } })).toBe(0);
    const logs = JSON.stringify(await db.activityLog.findMany({ where: { clinicId: s.clinicId } }));
    expect(logs).not.toContain(PASSWORD);
    expect(logs).not.toContain(account.password);
  });

  it("tanda % dan _ dalam pencarian bukan pola", async () => {
    const s = await createScenario(pool);
    expect((await listAccounts(db, s.actors.ADMIN, { search: "%", role: null, page: 1 })).total).toBe(0);
    expect((await listAccounts(db, s.actors.ADMIN, { search: "_", role: null, page: 1 })).total).toBe(0);
    expect((await listAccounts(db, s.actors.ADMIN, { search: "fiktif", role: "DOCTOR", page: 1 })).total).toBe(1);
  });
});

describe("data klinik", () => {
  it("ruangan yang dipakai tidak bisa dihapus, nama ganda ditolak", async () => {
    const s = await createScenario(pool);
    expect(await code(run(deleteNamed, s.actors.ADMIN, { kind: "room", id: s.roomId }))).toBe("IN_USE");
    expect(await code(run(deleteNamed, s.actors.ADMIN, { kind: "specialization", id: s.specializationId }))).toBe("IN_USE");
    expect(await code(run(saveNamed, s.actors.ADMIN, { kind: "room", id: null, name: "Ruang 1" }))).toBe("NAME_TAKEN");
  });

  it("jam buka diganti seluruhnya", async () => {
    const s = await createScenario(pool);
    const hour = (dayOfWeek: number) => ({ dayOfWeek, openMinute: 480, closeMinute: 1020 });
    await run(saveHours, s.actors.ADMIN, { hours: [hour(1), hour(2)] });
    await run(saveHours, s.actors.ADMIN, { hours: [hour(2), hour(3)] });
    expect((await getClinicSetup(db, s.actors.ADMIN)).hours.map((row) => row.dayOfWeek)).toEqual([2, 3]);
  });
});

describe("koreksi ketidakhadiran", () => {
  /** Pasien yang sudah tidak hadir di beberapa sesi, lewat layanan yang asli. */
  async function noShows(count: number) {
    const s = await createScenario(pool);
    const records: string[] = [];
    for (let i = 0; i < count; i++) {
      const sessionId = await addSession(pool, s, { startsIn: 180 + 90 * (i + 1) });
      const recordId = await book(db, s, 0, sessionId);
      await shiftSession(pool, sessionId, -1440 * (i + 1) - 600);
      await putInto(pool, recordId, "RECALLED");
      records.push(recordId);
    }
    for (const recordId of records) await run(markNoShow, s.actors.RECEPTIONIST, { recordId });
    const patient = () => db.patientProfile.findUniqueOrThrow({ where: { id: s.patients[0]!.id } });
    return { s, records, patient };
  }

  it("mencabut blokir yang dipicunya dan mengembalikan hitungan, status nomor tetap", async () => {
    const { s, records, patient } = await noShows(3);
    expect((await patient()).onlineBlockedUntil).not.toBeNull();
    expect(await run(voidStrike, s.actors.ADMIN, { recordId: records[2]!, reason: "Salah tekan" })).toEqual({ lifted: true });
    expect(await patient()).toMatchObject({ onlineBlockedUntil: null, strikesCountedFrom: null });
    expect(await getRecord(pool, records[2]!)).toMatchObject({ status: "NO_SHOW" });
    expect(await code(run(voidStrike, s.actors.ADMIN, { recordId: records[2]!, reason: "Lagi" }))).toBe("STATUS_CHANGED");
    // Dua catatan sisanya masih dihitung, jadi satu lagi memicu blokir baru.
    const again = await addSession(pool, s, { startsIn: 300 });
    const recordId = await book(db, s, 0, again);
    await shiftSession(pool, again, -365);
    await putInto(pool, recordId, "RECALLED");
    await run(markNoShow, s.actors.RECEPTIONIST, { recordId });
    expect((await patient()).onlineBlockedUntil).not.toBeNull();
  });

  it("catatan yang tidak memicu blokir tidak mencabutnya", async () => {
    const { s, records, patient } = await noShows(3);
    const before = await patient();
    expect(await run(voidStrike, s.actors.ADMIN, { recordId: records[0]!, reason: "Salah tekan" })).toEqual({ lifted: false });
    expect((await patient()).onlineBlockedUntil).toEqual(before.onlineBlockedUntil);
    const list = await listStrikes(db, s.actors.ADMIN, { page: 1 });
    expect(list.total).toBe(3);
    expect(list.rows.find((row) => row.recordId === records[2])).toMatchObject({ triggeredBlock: true });
    expect(list.rows.find((row) => row.recordId === records[0])).toMatchObject({ reason: "Salah tekan", triggeredBlock: false });
  });

  it("hanya untuk ketidakhadiran reservasi online", async () => {
    const s = await createScenario(pool);
    const waiting = await book(db, s);
    expect(await code(run(voidStrike, s.actors.ADMIN, { recordId: waiting, reason: "Uji" }))).toBe("STATUS_CHANGED");
    const walkIn = await run(registerWalkIn, s.actors.RECEPTIONIST, { sessionId: s.sessionId, patient: { name: "Tamu", phone: "080000000001" } });
    await putInto(pool, walkIn.recordId, "NO_SHOW");
    expect(await code(run(voidStrike, s.actors.ADMIN, { recordId: walkIn.recordId, reason: "Uji" }))).toBe("STATUS_CHANGED");
  });
});
