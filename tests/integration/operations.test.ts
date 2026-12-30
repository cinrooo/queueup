import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { getDb } from "@/server/db";
import type { Actor } from "@/server/policies/authorize";
import { getBoard, getUpcoming } from "@/server/queries/board";
import type { Tx } from "@/server/services/locks";
import { callNext, checkIn, finishConsultation, markNoShow, recall, skip, startConsultation } from "@/server/services/queue";
import { bookOnline, cancelAppointment, registerWalkIn } from "@/server/services/reservations";
import { addQuota, cancelSession, closeRegistration, completeSession, declineLeave, requestLeave, reviewRecord } from "@/server/services/sessions";
import { createPool, createUser, getSession } from "../helpers/fixtures";
import { addSession, ageCall, book, createScenario, getRecord, putInto, setSession, shiftSession, type Scenario } from "../helpers/scenario";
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
const secondDesk = async (s: Scenario): Promise<Actor> => ({ ...s.actors.RECEPTIONIST, userId: await createUser(pool, s.clinicId, "RECEPTIONIST") });

describe("dua resepsionis menekan tombol yang sama bersamaan", () => {
  type Work = (tx: Tx, actor: Actor, s: Scenario, recordId: string) => Promise<unknown>;
  const CASES: [string, Parameters<typeof putInto>[2], Work, string][] = [
    ["check-in", "WAITING", (tx, a, _, recordId) => checkIn(tx, a, { recordId }), "ALREADY_PRESENT"],
    ["datang kembali", "SKIPPED", (tx, a, _, recordId) => checkIn(tx, a, { recordId }), "ALREADY_PRESENT"],
    ["panggil berikutnya", "PRESENT", (tx, a, s) => callNext(tx, a, { sessionId: s.sessionId }), "SOMEONE_CALLED"],
    ["panggil ulang", "CALLED", (tx, a, _, recordId) => recall(tx, a, { recordId }), "ALREADY_RECALLED"],
    ["lewati", "CALLED", (tx, a, _, recordId) => skip(tx, a, { recordId }), "STATUS_CHANGED"],
    ["mulai", "CALLED", (tx, a, _, recordId) => startConsultation(tx, a, { recordId }), "STATUS_CHANGED"],
    ["selesai", "IN_CONSULTATION", (tx, a, _, recordId) => finishConsultation(tx, a, { recordId }), "STATUS_CHANGED"],
    ["tidak hadir", "RECALLED", (tx, a, _, recordId) => markNoShow(tx, a, { recordId }), "STATUS_CHANGED"],
    ["batalkan nomor", "WAITING", (tx, a, _, recordId) => cancelAppointment(tx, a, { recordId, reason: "Uji" }), "STATUS_CHANGED"],
    ["tambah kuota", "WAITING", (tx, a, s) => addQuota(tx, a, { sessionId: s.sessionId, amount: 3, reason: "Uji", expectedCapacity: 12 }), "STATUS_CHANGED"],
    ["tutup pendaftaran", "WAITING", (tx, a, s) => closeRegistration(tx, a, { sessionId: s.sessionId }), "STATUS_CHANGED"],
  ];

  it.each(CASES)("%s: tepat satu yang berhasil", async (_, state, work, loser) => {
    const s = await createScenario(pool);
    const recordId = await book(db, s);
    await shiftSession(pool, s.sessionId, -190);
    await putInto(pool, recordId, state);
    const desks = [s.actors.RECEPTIONIST, await secondDesk(s)];
    const logs = () => db.activityLog.count({ where: { clinicId: s.clinicId } });
    const before = await logs();
    const results = await Promise.all(desks.map((desk) => code(db.$transaction((tx) => work(tx, desk, s, recordId)))));
    expect(results.toSorted()).toEqual(["OK", loser].toSorted());
    expect(await logs()).toBe(before + 1);
    const session = await getSession(pool, s.sessionId);
    expect(session.booked_count).toBe(session.actual_count);
  });

  it("peninjauan dan penyelesaian sesi juga hanya sekali", async () => {
    const s = await createScenario(pool);
    const recordId = await book(db, s);
    await setSession(pool, s.sessionId, "REGISTRATION_CLOSED");
    const desks = [s.actors.RECEPTIONIST, await secondDesk(s)];
    const reviewed = await Promise.all(desks.map((d) => code(run(reviewRecord, d, { recordId, expected: "NO_SHOW" }))));
    expect(reviewed.toSorted()).toEqual(["OK", "STATUS_CHANGED"]);
    const finished = await Promise.all(desks.map((d) => code(run(completeSession, d, { sessionId: s.sessionId }))));
    expect(finished.toSorted()).toEqual(["OK", "STATUS_CHANGED"]);
    expect(await db.notification.count({ where: { queueRecordId: recordId, kind: "NO_SHOW" } })).toBe(1);
  });

  it("satu mendaftarkan pasien saat yang lain menutup pendaftaran: tidak ada pasien yang terselip", async () => {
    for (let i = 0; i < 8; i++) {
      const s = await createScenario(pool);
      const [walkIn, close] = await Promise.all([
        code(run(registerWalkIn, s.actors.RECEPTIONIST, { sessionId: s.sessionId, patient: { patientId: s.patients[0]!.id } })),
        code(run(closeRegistration, await secondDesk(s), { sessionId: s.sessionId })),
      ]);
      expect(close).toBe("OK");
      expect(["OK", "SESSION_NOT_OPEN"]).toContain(walkIn);
      expect((await getSession(pool, s.sessionId)).actual_count).toBe(walkIn === "OK" ? 1 : 0);
    }
  });
});

describe("tambah kuota", () => {
  it("membuka tempat di sesi penuh, dan alasannya tercatat", async () => {
    const s = await createScenario(pool, { quota: 1, patients: 3 });
    await book(db, s, 0);
    expect(await code(run(bookOnline, s.patients[1]!.actor, { sessionId: s.sessionId }))).toBe("SESSION_FULL");
    expect(await run(addQuota, s.actors.RECEPTIONIST, { sessionId: s.sessionId, amount: 1, reason: " Dokter bersedia ", expectedCapacity: 1 })).toBe(2);
    await book(db, s, 1);
    expect(await code(run(bookOnline, s.patients[2]!.actor, { sessionId: s.sessionId }))).toBe("SESSION_FULL");
    expect(await db.activityLog.findFirst({ where: { objectId: s.sessionId, action: "session.add_quota" } })).toMatchObject({
      actorUserId: s.receptionistId, reason: "Dokter bersedia", details: { from: 1, to: 2 },
    });
  });

  it("menolak angka yang tidak sah, tanpa alasan, dan sesi yang tidak lagi buka", async () => {
    const s = await createScenario(pool);
    const input = { sessionId: s.sessionId, amount: 1, reason: "Uji", expectedCapacity: 12 };
    for (const bad of [{ amount: 0 }, { amount: -5 }, { amount: 1.5 }, { amount: NaN }, { reason: "  " }]) {
      await expect(run(addQuota, s.actors.ADMIN, { ...input, ...bad })).rejects.toThrow("tidak sah");
    }
    for (const status of ["REGISTRATION_CLOSED", "COMPLETED"] as const) {
      await setSession(pool, s.sessionId, status);
      expect(await code(run(addQuota, s.actors.ADMIN, input))).toBe("SESSION_NOT_OPEN");
    }
  });
});

describe("pasien terlambat dan tidak hadir", () => {
  it("yang terlambat tetap memegang nomornya, juga setelah pendaftaran ditutup, dan masuk menurut angkanya", async () => {
    const s = await createScenario(pool, { patients: 3 });
    const ids = [await book(db, s, 0), await book(db, s, 1), await book(db, s, 2)] as const;
    await shiftSession(pool, s.sessionId, -240); // Sesi sudah berjalan satu jam.
    const desk = s.actors.RECEPTIONIST;
    await run(checkIn, desk, { recordId: ids[1] });
    await run(checkIn, desk, { recordId: ids[2] });
    expect(await run(callNext, desk, { sessionId: s.sessionId })).toBe("A-002");
    await run(closeRegistration, desk, { sessionId: s.sessionId });
    await run(checkIn, desk, { recordId: ids[0] });
    await run(startConsultation, desk, { recordId: ids[1] });
    // Nomor 1 datang paling akhir, tetapi dipanggil sebelum nomor 3.
    expect(await run(callNext, desk, { sessionId: s.sessionId })).toBe("A-001");
  });

  it("yang sudah ditandai tidak hadir harus memakai nomor baru, dan ditolak setelah pendaftaran ditutup", async () => {
    const s = await createScenario(pool, { quota: 1 });
    const desk = s.actors.RECEPTIONIST;
    const recordId = await book(db, s);
    await shiftSession(pool, s.sessionId, -190);
    await putInto(pool, recordId, "PRESENT");
    await run(callNext, desk, { sessionId: s.sessionId });
    await ageCall(pool, recordId);
    await run(recall, desk, { recordId });
    await run(markNoShow, desk, { recordId });
    expect(await code(run(checkIn, desk, { recordId }))).toBe("STATUS_CHANGED");
    const patient = { patientId: s.patients[0]!.id };
    const again = await run(registerWalkIn, desk, { sessionId: s.sessionId, patient });
    expect(again.number).toBe("A-002");
    await run(cancelAppointment, desk, { recordId: again.recordId, reason: "Uji" });
    await run(closeRegistration, desk, { sessionId: s.sessionId });
    expect(await code(run(registerWalkIn, desk, { sessionId: s.sessionId, patient }))).toBe("SESSION_NOT_OPEN");
  });

  it("papan loket memisahkan yang hadir, dilewati, dan belum datang", async () => {
    const s = await createScenario(pool, { patients: 3, duration: 120 });
    const ids = [await book(db, s, 0), await book(db, s, 1), await book(db, s, 2)] as const;
    await shiftSession(pool, s.sessionId, -190);
    await putInto(pool, ids[0], "PRESENT");
    await putInto(pool, ids[1], "SKIPPED");
    const { sessions } = await getBoard(db, s.actors.RECEPTIONIST);
    expect(sessions[0]!.records.map((r) => [r.isPresent, r.wasSkipped])).toEqual([[true, false], [false, true], [false, false]]);
  });
});

describe("pengajuan libur", () => {
  it("menunggu keputusan admin tanpa mengubah sesi, dan bisa diajukan lagi setelah ditolak", async () => {
    const s = await createScenario(pool);
    const recordId = await book(db, s);
    const ask = (reason: string) => run(requestLeave, s.actors.DOCTOR, { sessionId: s.sessionId, reason });
    const view = async (actor: Actor) => (await getUpcoming(db, actor)).sessions.find((x) => x.id === s.sessionId);
    await ask("Seminar");
    expect(await code(ask("Lagi"))).toBe("LEAVE_PENDING");
    expect((await getSession(pool, s.sessionId)).status).toBe("OPEN");
    expect((await getRecord(pool, recordId)).status).toBe("WAITING");
    expect(await view(s.actors.ADMIN)).toMatchObject({ leaveReason: "Seminar", leaveDeclined: null });
    expect(await view(s.actors.DOCTOR)).toMatchObject({ leaveReason: "Seminar" });
    // Resepsionis tidak punya urusan dengan alasan libur dokter.
    expect(await view(s.actors.RECEPTIONIST)).toMatchObject({ leaveReason: null, leaveDeclined: null });

    await run(declineLeave, s.actors.ADMIN, { sessionId: s.sessionId, reason: "Pasien sudah penuh" });
    expect(await view(s.actors.DOCTOR)).toMatchObject({ leaveReason: null, leaveDeclined: "Pasien sudah penuh" });
    expect(await code(run(declineLeave, s.actors.ADMIN, { sessionId: s.sessionId, reason: "Dua kali" }))).toBe("STATUS_CHANGED");
    await ask("Sakit");
    await run(cancelSession, s.actors.ADMIN, { sessionId: s.sessionId, reason: "Dokter sakit" });
    expect(await view(s.actors.ADMIN)).toMatchObject({ status: "CANCELLED", leaveReason: null });
    expect((await getRecord(pool, recordId)).status).toBe("CANCELLED");
    expect(await code(ask("Terlambat"))).toBe("SESSION_NOT_ACTIVE");
  });

  it("ditolak untuk sesi yang sudah dimulai, dan hanya satu dari dua pengajuan serentak yang tersimpan", async () => {
    const s = await createScenario(pool);
    const ask = () => code(run(requestLeave, s.actors.DOCTOR, { sessionId: s.sessionId, reason: "Uji" }));
    expect((await Promise.all([ask(), ask(), ask()])).toSorted()).toEqual(["LEAVE_PENDING", "LEAVE_PENDING", "OK"]);
    const other = await createScenario(pool);
    await shiftSession(pool, other.sessionId, -181);
    expect(await code(run(requestLeave, other.actors.DOCTOR, { sessionId: other.sessionId, reason: "Uji" }))).toBe("SESSION_STARTED");
  });
});

describe("isolasi data layar operasional", () => {
  it("papan, peninjauan, dan jadwal tidak pernah memuat klinik lain", async () => {
    const [mine, other] = [await createScenario(pool), await createScenario(pool)];
    await book(db, other);
    for (const role of ["DOCTOR", "RECEPTIONIST", "ADMIN"] as const) {
      expect((await getBoard(db, mine.actors[role], other.sessionId)).sessions).toEqual([]);
      const ids = (await getUpcoming(db, mine.actors[role])).sessions.map((x) => x.id);
      expect(ids).toContain(mine.sessionId);
      expect(ids).not.toContain(other.sessionId);
    }
    await expect(getUpcoming(db, mine.actors.PATIENT)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("dokter tidak bisa membuka sesi dokter lain, dan sesi lama tetap bisa ditinjau", async () => {
    const s = await createScenario(pool);
    const old = await addSession(pool, s, { startsIn: 300 });
    await shiftSession(pool, old, -3 * 24 * 60);
    expect((await getBoard(db, s.actors.RECEPTIONIST, old)).sessions).toHaveLength(1);
    const stranger = { ...s.actors.DOCTOR, userId: await createUser(pool, s.clinicId, "DOCTOR") };
    expect((await getBoard(db, stranger, old)).sessions).toEqual([]);
  });
});
