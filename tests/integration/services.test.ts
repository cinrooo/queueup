import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient, QueueStatus, UserRole } from "@/generated/prisma/client";
import { getDb } from "@/server/db";
import type { Actor } from "@/server/policies/authorize";
import { scopeFor } from "@/server/policies/authorize";
import type { Action } from "@/server/policies/permissions";
import type { Tx } from "@/server/services/locks";
import { callNext, checkIn, finishConsultation, markNoShow, recall, skip, startConsultation } from "@/server/services/queue";
import { bookOnline, cancelAppointment, registerWalkIn, searchPatients } from "@/server/services/reservations";
import {
  addQuota, cancelSession, closeForgottenSessions, closeRegistration, completeSession, declineLeave, ensureUpcomingSessions,
  listSessionsNeedingReview, requestLeave, reviewRecord,
} from "@/server/services/sessions";
import { countRows, createPool, createUser, getSession, insert } from "../helpers/fixtures";
import {
  addSession, ageCall, book, createScenario, failingTx, getRecord, putInto, setSession, shiftSession, snapshot,
  type Scenario,
} from "../helpers/scenario";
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

const outcomes = async <T>(jobs: Promise<T>[]) => {
  const results = await Promise.allSettled(jobs);
  return {
    ok: results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : [])),
    failed: results.flatMap((r) => (r.status === "rejected" ? [(r.reason as { code?: string }).code ?? String(r.reason)] : [])),
  };
};

const numbers = (count: number) => Array.from({ length: count }, (_, i) => `A-${String(i + 1).padStart(3, "0")}`);

describe("50 reservasi online serentak lewat layanan", () => {
  it("memberi 50 nomor berbeda, dengan log dan notifikasi yang lengkap", async () => {
    const s = await createScenario(pool, { quota: 50, patients: 50 });
    const { ok, failed } = await outcomes(s.patients.map((p) => run(bookOnline, p.actor, { sessionId: s.sessionId })));
    expect(failed).toEqual([]);
    expect(ok.map((r) => r.number).toSorted()).toEqual(numbers(50));
    expect(await getSession(pool, s.sessionId)).toMatchObject({ booked_count: 50, last_number: 50, actual_count: 50 });
    expect(await countRows(pool, s.clinicId)).toEqual({ appointments: 50, queue_records: 50, notifications: 50, activity_logs: 50 });
  });

  it("berhenti tepat di kuota 12 dan menolak 38 sisanya tanpa sisa data", async () => {
    const s = await createScenario(pool, { quota: 12, patients: 50 });
    const { ok, failed } = await outcomes(s.patients.map((p) => run(bookOnline, p.actor, { sessionId: s.sessionId })));
    expect(ok.map((r) => r.number).toSorted()).toEqual(numbers(12));
    expect(failed).toEqual(Array(38).fill("SESSION_FULL"));
    expect(await countRows(pool, s.clinicId)).toEqual({ appointments: 12, queue_records: 12, notifications: 12, activity_logs: 12 });
  });

  it("memberi satu nomor yang sama untuk pasien yang menekan 10 kali", async () => {
    const s = await createScenario(pool);
    const { ok, failed } = await outcomes(Array.from({ length: 10 }, () => run(bookOnline, s.actors.PATIENT, { sessionId: s.sessionId })));
    expect(failed).toEqual([]);
    expect(new Set(ok.map((r) => r.recordId)).size).toBe(1);
    expect(ok.filter((r) => !r.existing)).toHaveLength(1);
    expect(await getSession(pool, s.sessionId)).toMatchObject({ booked_count: 1, last_number: 1 });
  });

  it("menjaga kuota saat reservasi, walk-in, dan pembatalan terjadi bersamaan", async () => {
    const s = await createScenario(pool, { quota: 10, patients: 30 });
    const first = [];
    for (let i = 0; i < 10; i++) first.push(await book(db, s, i));
    const { failed } = await outcomes<unknown>([
      ...first.slice(0, 5).map((recordId) => run(cancelAppointment, s.actors.RECEPTIONIST, { recordId, reason: "Diminta pasien" })),
      ...s.patients.slice(10, 20).map((p) => run(bookOnline, p.actor, { sessionId: s.sessionId })),
      ...s.patients.slice(20).map((p) => run(registerWalkIn, s.actors.RECEPTIONIST, { sessionId: s.sessionId, patient: { patientId: p.id } })),
    ]);
    expect(new Set(failed)).toEqual(new Set(["SESSION_FULL"]));
    const session = await getSession(pool, s.sessionId);
    expect(session.booked_count).toBe(session.actual_count);
    expect(session.booked_count).toBeLessThanOrEqual(10);
    const { rows } = await pool.query("SELECT number FROM queue_records WHERE practice_session_id = $1 ORDER BY number", [s.sessionId]);
    expect(rows.map((r) => r.number)).toEqual(Array.from({ length: rows.length }, (_, i) => i + 1));
  });
});

describe("rollback di setiap panggilan database", () => {
  type Case = [string, (s: Scenario) => Promise<(tx: Tx) => Promise<unknown>>];
  const cases: Case[] = [
    ["reservasi online", async (s) => (tx) => bookOnline(tx, s.actors.PATIENT, { sessionId: s.sessionId })],
    ["walk-in pasien baru", async (s) => (tx) => registerWalkIn(tx, s.actors.RECEPTIONIST, { sessionId: s.sessionId, patient: { name: "Baru", phone: "081200000000" } })],
    ["pembatalan pasien", async (s) => { const recordId = await book(db, s); return (tx) => cancelAppointment(tx, s.actors.PATIENT, { recordId }); }],
    ["check-in", async (s) => { const recordId = await book(db, s); return (tx) => checkIn(tx, s.actors.RECEPTIONIST, { recordId }); }],
    ["panggil berikutnya", async (s) => { await putInto(pool, await book(db, s), "PRESENT"); return (tx) => callNext(tx, s.actors.DOCTOR, { sessionId: s.sessionId }); }],
    ["panggil ulang", async (s) => { const recordId = await book(db, s); await putInto(pool, recordId, "CALLED"); return (tx) => recall(tx, s.actors.DOCTOR, { recordId }); }],
    ["lewati", async (s) => { const recordId = await book(db, s); await putInto(pool, recordId, "CALLED"); return (tx) => skip(tx, s.actors.DOCTOR, { recordId }); }],
    ["mulai konsultasi", async (s) => { const recordId = await book(db, s); await putInto(pool, recordId, "CALLED"); return (tx) => startConsultation(tx, s.actors.DOCTOR, { recordId }); }],
    ["selesai konsultasi", async (s) => { const recordId = await book(db, s); await putInto(pool, recordId, "IN_CONSULTATION"); return (tx) => finishConsultation(tx, s.actors.DOCTOR, { recordId }); }],
    ["tidak hadir yang memicu blokir", async (s) => {
      await addStrikes(s, [1, 2]);
      const recordId = await book(db, s);
      await putInto(pool, recordId, "RECALLED");
      return (tx) => markNoShow(tx, s.actors.RECEPTIONIST, { recordId });
    }],
    ["pembatalan sesi", async (s) => { await book(db, s); return (tx) => cancelSession(tx, s.actors.ADMIN, { sessionId: s.sessionId, reason: "Dokter sakit" }); }],
    ["tambah kuota", async (s) => (tx) => addQuota(tx, s.actors.RECEPTIONIST, { sessionId: s.sessionId, amount: 2, reason: "Uji", expectedCapacity: 12 })],
    ["pengajuan libur", async (s) => (tx) => requestLeave(tx, s.actors.DOCTOR, { sessionId: s.sessionId, reason: "Uji" })],
    ["peninjauan", async (s) => { const recordId = await book(db, s); await setSession(pool, s.sessionId, "REGISTRATION_CLOSED"); return (tx) => reviewRecord(tx, s.actors.RECEPTIONIST, { recordId, expected: "NO_SHOW" }); }],
    ["tutup pendaftaran", async (s) => (tx) => closeRegistration(tx, s.actors.RECEPTIONIST, { sessionId: s.sessionId })],
  ];

  it.each(cases)("%s", async (_, prepare) => {
    const s = await createScenario(pool);
    const work = await prepare(s);
    const before = await snapshot(pool, s.clinicId);
    let points = 0;
    for (let failAt = 1; ; failAt++) {
      expect(failAt).toBeLessThan(40);
      const error = await db.$transaction((tx) => work(failingTx(tx, failAt))).then(() => null, (e: Error) => e);
      if (!error) break; // Semua titik sudah dicoba, dan kali ini transaksinya berhasil.
      expect(error.message).toContain("sengaja gagal");
      expect(await snapshot(pool, s.clinicId)).toEqual(before);
      points++;
    }
    expect(points).toBeGreaterThanOrEqual(3);
    expect(await snapshot(pool, s.clinicId)).not.toEqual(before);
  });
});

/** Ketidakhadiran di sesi lampau, dalam hari yang lalu. */
async function addStrikes(s: Scenario, daysAgo: number[], patientIndex = 0) {
  for (const days of daysAgo) {
    const sessionId = await addSession(pool, s, { startsIn: 240 });
    const recordId = await book(db, s, patientIndex, sessionId);
    await putInto(pool, recordId, "NO_SHOW");
    await shiftSession(pool, sessionId, -days * 24 * 60);
  }
}

describe("semua tindakan terhadap semua keadaan nomor", () => {
  const STATES = ["WAITING", "PRESENT", "SKIPPED", "CALLED", "RECALLED", "IN_CONSULTATION", "COMPLETED", "CANCELLED", "NO_SHOW"] as const;
  const ACTIONS = { checkIn, recall, skip, startConsultation, finishConsultation, markNoShow };
  const cancel = (tx: Tx, actor: Actor, input: { recordId: string }) => cancelAppointment(tx, actor, { ...input, reason: "Uji" });
  const SUCCESS: Record<string, Partial<Record<(typeof STATES)[number], QueueStatus>>> = {
    checkIn: { WAITING: "WAITING", SKIPPED: "WAITING" },
    recall: { CALLED: "CALLED" },
    skip: { CALLED: "WAITING", RECALLED: "WAITING" },
    startConsultation: { CALLED: "IN_CONSULTATION", RECALLED: "IN_CONSULTATION" },
    finishConsultation: { IN_CONSULTATION: "COMPLETED" },
    markNoShow: { RECALLED: "NO_SHOW" },
    cancel: { WAITING: "CANCELLED", PRESENT: "CANCELLED", SKIPPED: "CANCELLED", CALLED: "CANCELLED", RECALLED: "CANCELLED" },
  };

  it.each(Object.entries({ ...ACTIONS, cancel }))("%s", async (name, action) => {
    for (const state of STATES) {
      const s = await createScenario(pool);
      const recordId = await book(db, s);
      // Check-in dan layanan loket berlangsung di hari sesinya.
      await shiftSession(pool, s.sessionId, -190);
      await putInto(pool, recordId, state);
      const before = await snapshot(pool, s.clinicId);
      const error = await run<{ recordId: string }, unknown>(action, s.actors.RECEPTIONIST, { recordId }).then(() => null, (e: Error) => e);
      const expected = SUCCESS[name]![state];
      if (expected) {
        expect(error, `${name} dari ${state}`).toBeNull();
        expect((await getRecord(pool, recordId)).status).toBe(expected);
        expect((await snapshot(pool, s.clinicId)).activity_logs!.length).toBe(before.activity_logs!.length + 1);
      } else {
        expect(error, `${name} dari ${state}`).toMatchObject({ name: "RuleError" });
        expect(await snapshot(pool, s.clinicId)).toEqual(before);
      }
    }
  });
});

describe("siapa boleh melakukan apa, lewat layanan sungguhan", () => {
  type Input = { recordId: string; sessionId: string; reason: string; expected: "NO_SHOW" };
  type Service = (tx: Tx, actor: Actor, input: Input) => Promise<unknown>;
  const SERVICES: [string, Action, Parameters<typeof putInto>[2], Service][] = [
    ["reservasi online", "appointment.create_online", "NO_SHOW", bookOnline],
    ["walk-in", "appointment.create_walk_in", "WAITING", (tx, a, i) => registerWalkIn(tx, a, { sessionId: i.sessionId, patient: { name: "Fiktif", phone: "081200000000" } })],
    ["batalkan", "appointment.cancel", "WAITING", cancelAppointment],
    ["check-in", "queue.check_in", "WAITING", checkIn],
    ["panggil berikutnya", "queue.call", "PRESENT", callNext],
    ["panggil ulang", "queue.call", "CALLED", recall],
    ["lewati", "queue.call", "CALLED", skip],
    ["mulai", "queue.consult", "CALLED", startConsultation],
    ["selesai", "queue.consult", "IN_CONSULTATION", finishConsultation],
    ["tidak hadir", "queue.mark_no_show", "RECALLED", markNoShow],
    ["tutup pendaftaran", "session.close", "WAITING", closeRegistration],
    ["tinjau", "session.close", "WAITING", async (tx, a, i) => { await tx.$executeRaw`UPDATE practice_sessions SET status = 'REGISTRATION_CLOSED' WHERE id = ${i.sessionId}::uuid`; return reviewRecord(tx, a, i); }],
    ["selesaikan sesi", "session.close", "CANCELLED", async (tx, a, i) => { await tx.$executeRaw`UPDATE practice_sessions SET status = 'REGISTRATION_CLOSED' WHERE id = ${i.sessionId}::uuid`; return completeSession(tx, a, i); }],
    ["tambah kuota", "session.add_quota", "WAITING", (tx, a, i) => addQuota(tx, a, { ...i, amount: 1, expectedCapacity: 12 })],
    ["ajukan libur", "schedule.request_leave", "WAITING", requestLeave],
    ["tolak libur", "session.cancel", "WAITING", async (tx, a, i) => { await tx.$executeRaw`INSERT INTO activity_logs (clinic_id, action, object_type, object_id) SELECT clinic_id, 'schedule.request_leave', 'practice_session', id FROM practice_sessions WHERE id = ${i.sessionId}::uuid`; return declineLeave(tx, a, i); }],
    ["batalkan sesi", "session.cancel", "WAITING", cancelSession],
    ["cari pasien", "appointment.create_walk_in", "WAITING", (tx, a) => searchPatients(tx, a, "Fiktif")],
  ];

  it.each(SERVICES)("%s", async (name, action, state, service) => {
    const other = await createScenario(pool);
    for (const role of ["PATIENT", "DOCTOR", "RECEPTIONIST", "ADMIN"] as UserRole[]) {
      const s = await createScenario(pool);
      const recordId = await book(db, s);
      await putInto(pool, recordId, state);
      const input: Input = { recordId, sessionId: s.sessionId, reason: "Uji", expected: "NO_SHOW" };
      const attempt = (actor: Actor) => run(service, actor, input).then(() => "OK", (e: { code?: string }) => e.code ?? String(e));

      // Peran yang sama dari klinik lain tidak pernah menemukan datanya.
      if (name !== "cari pasien") {
        expect(await attempt(other.actors[role]), `${role} klinik lain`).toMatch(/^(NOT_FOUND|FORBIDDEN)$/);
      }
      // Peran yang sama di klinik ini, tetapi bukan pemilik datanya.
      const scope = scopeFor(role, action);
      if ((scope === "own" && name !== "reservasi online") || scope === "own_doctor") {
        const stranger = { ...s.actors[role], userId: await createUser(pool, s.clinicId, role) };
        expect(await attempt(stranger), `${role} lain`).toBe("FORBIDDEN");
      }
      if (name === "check-in") await shiftSession(pool, s.sessionId, -190);
      expect(await attempt(s.actors[role]), role).toBe(scope ? "OK" : "FORBIDDEN");
    }
  });

  it("pencarian hanya di klinik sendiri, tanpa membocorkan kolom lain, dan aman dari karakter pola", async () => {
    const [mine, other] = [await createScenario(pool, { patients: 2 }), await createScenario(pool)];
    await pool.query("UPDATE patient_profiles SET name = 'Siti 100%_Fiktif' WHERE id = $1", [mine.patients[0]!.id]);
    await pool.query("UPDATE patient_profiles SET name = 'Siti Klinik Lain' WHERE id = $1", [other.patients[0]!.id]);
    const found = await searchPatients(db, mine.actors.RECEPTIONIST, "siti");
    expect(found.map((p) => p.id)).toEqual([mine.patients[0]!.id]);
    expect(Object.keys(found[0]!).toSorted()).toEqual(["blockedUntil", "id", "name", "phone"]);
    expect(await searchPatients(db, mine.actors.RECEPTIONIST, "%_")).toHaveLength(1);
    expect(await searchPatients(db, mine.actors.RECEPTIONIST, "%%")).toHaveLength(0);
    expect(await searchPatients(db, mine.actors.RECEPTIONIST, "a")).toHaveLength(0);
  });
});

describe("aturan reservasi", () => {
  it("menolak kurang dari 1 jam sebelum sesi dan lebih dari 7 hari ke depan", async () => {
    for (const [startsIn, code] of [[59, "BOOKING_CLOSED"], [-10, "BOOKING_CLOSED"], [8 * 24 * 60, "TOO_FAR"]] as const) {
      const s = await createScenario(pool, { startsIn });
      await expect(run(bookOnline, s.actors.PATIENT, { sessionId: s.sessionId })).rejects.toMatchObject({ code });
    }
    const s = await createScenario(pool, { startsIn: 61 });
    await book(db, s);
  });

  it("menolak sesi yang tidak lagi buka", async () => {
    for (const status of ["REGISTRATION_CLOSED", "CANCELLED"] as const) {
      const s = await createScenario(pool);
      await setSession(pool, s.sessionId, status);
      await expect(run(bookOnline, s.actors.PATIENT, { sessionId: s.sessionId })).rejects.toMatchObject({ code: "SESSION_NOT_OPEN" });
      await expect(run(registerWalkIn, s.actors.RECEPTIONIST, { sessionId: s.sessionId, patient: { patientId: s.patients[0]!.id } })).rejects.toMatchObject({ code: "SESSION_NOT_OPEN" });
    }
  });

  it("pasien membatalkan sampai 2 jam sebelum sesi, setelah itu hanya staf dengan alasan", async () => {
    const s = await createScenario(pool, { startsIn: 121, patients: 2, quota: 2 });
    const [first, second] = [await book(db, s, 0), await book(db, s, 1)];
    await run(cancelAppointment, s.patients[0]!.actor, { recordId: first });
    await shiftSession(pool, s.sessionId, -2);
    await expect(run(cancelAppointment, s.patients[1]!.actor, { recordId: second })).rejects.toMatchObject({ code: "CANCEL_TOO_LATE" });
    await expect(run(cancelAppointment, s.actors.RECEPTIONIST, { recordId: second, reason: "  " })).rejects.toThrow("wajib beralasan");
    await run(cancelAppointment, s.actors.RECEPTIONIST, { recordId: second, reason: "Diminta pasien" });
    const { rows } = await pool.query("SELECT cancelled_by, cancel_reason FROM appointments WHERE clinic_id = $1 ORDER BY created_at", [s.clinicId]);
    expect(rows).toEqual([{ cancelled_by: "PATIENT", cancel_reason: null }, { cancelled_by: "RECEPTIONIST", cancel_reason: "Diminta pasien" }]);
    // Kuota kembali, tetapi nomornya tidak dipakai ulang.
    const again = await run(bookOnline, s.patients[0]!.actor, { sessionId: s.sessionId });
    expect(again).toMatchObject({ number: "A-003", existing: false });
  });

  it("walk-in langsung hadir pada hari sesinya, dan ditolak bila sudah punya nomor aktif", async () => {
    const s = await createScenario(pool, { startsIn: -10 });
    const patient = { patientId: s.patients[0]!.id };
    const { recordId } = await run(registerWalkIn, s.actors.RECEPTIONIST, { sessionId: s.sessionId, patient });
    expect(await getRecord(pool, recordId)).toMatchObject({ is_present: true, status: "WAITING" });
    await expect(run(registerWalkIn, s.actors.RECEPTIONIST, { sessionId: s.sessionId, patient })).rejects.toMatchObject({ code: "ALREADY_QUEUED", details: { number: "A-001" } });

    const later = await addSession(pool, s, { startsIn: 3 * 24 * 60 });
    const future = await run(registerWalkIn, s.actors.RECEPTIONIST, { sessionId: later, patient });
    expect((await getRecord(pool, future.recordId)).is_present).toBe(false);
    await expect(run(checkIn, s.actors.RECEPTIONIST, { recordId: future.recordId })).rejects.toMatchObject({ code: "NOT_SESSION_DAY" });
  });
});

describe("memanggil pasien", () => {
  const scenarioInProgress = async (patients: number) => {
    const s = await createScenario(pool, { patients });
    const ids: string[] = [];
    for (let i = 0; i < patients; i++) ids.push(await book(db, s, i));
    await shiftSession(pool, s.sessionId, -190);
    return { s, ids, next: () => run(callNext, s.actors.RECEPTIONIST, { sessionId: s.sessionId }) };
  };

  it("mengambil nomor terkecil yang hadir, dan yang belum datang tidak menahan antrean", async () => {
    const { s, ids, next } = await scenarioInProgress(3);
    await expect(next()).rejects.toMatchObject({ code: "NO_ONE_WAITING" });
    await run(checkIn, s.actors.RECEPTIONIST, { recordId: ids[2]! });
    await run(checkIn, s.actors.RECEPTIONIST, { recordId: ids[1]! });
    expect(await next()).toBe("A-002");
    await expect(next()).rejects.toMatchObject({ code: "SOMEONE_CALLED" });
    await run(startConsultation, s.actors.DOCTOR, { recordId: ids[1]! });
    expect(await next()).toBe("A-003");
    await expect(run(startConsultation, s.actors.DOCTOR, { recordId: ids[2]! })).rejects.toMatchObject({ code: "SOMEONE_IN_CONSULTATION" });
  });

  it("hanya satu panggilan yang berhasil saat dokter dan resepsionis menekan bersamaan", async () => {
    const { s, ids } = await scenarioInProgress(4);
    for (const recordId of ids) await run(checkIn, s.actors.RECEPTIONIST, { recordId });
    const { ok, failed } = await outcomes(Array.from({ length: 8 }, (_, i) => run(callNext, i % 2 ? s.actors.DOCTOR : s.actors.RECEPTIONIST, { sessionId: s.sessionId })));
    expect(ok).toEqual(["A-001"]);
    expect(failed).toEqual(Array(7).fill("SOMEONE_CALLED"));
  });

  it("panggil ulang dan lewati menunggu 2 menit, masing-masing satu kali", async () => {
    const { s, ids, next } = await scenarioInProgress(2);
    const target = { recordId: ids[0]! };
    for (const recordId of ids) await run(checkIn, s.actors.RECEPTIONIST, { recordId });
    await next();
    await ageCall(pool, ids[0]!, 110);
    await expect(run(recall, s.actors.DOCTOR, target)).rejects.toMatchObject({ code: "TOO_EARLY" });
    await expect(run(skip, s.actors.DOCTOR, target)).rejects.toMatchObject({ code: "TOO_EARLY" });
    await expect(run(markNoShow, s.actors.RECEPTIONIST, target)).rejects.toMatchObject({ code: "RECALL_FIRST" });
    await ageCall(pool, ids[0]!, 11);
    await run(skip, s.actors.DOCTOR, target);
    expect(await getRecord(pool, ids[0]!)).toMatchObject({ status: "WAITING", is_present: false, skip_count: 1, call_count: 0 });

    // Yang dilewati tidak ikut dipanggil sampai melapor, lalu kembali ke urutan angkanya.
    expect(await next()).toBe("A-002");
    await run(checkIn, s.actors.RECEPTIONIST, target);
    await run(startConsultation, s.actors.DOCTOR, { recordId: ids[1]! });
    expect(await next()).toBe("A-001");
    await ageCall(pool, ids[0]!);
    await expect(run(skip, s.actors.DOCTOR, target)).rejects.toMatchObject({ code: "ALREADY_SKIPPED" });
    await run(recall, s.actors.DOCTOR, target);
    await expect(run(recall, s.actors.DOCTOR, target)).rejects.toMatchObject({ code: "ALREADY_RECALLED" });
    await run(markNoShow, s.actors.RECEPTIONIST, target);

    const { rows } = await pool.query(
      "SELECT action, from_status, to_status FROM activity_logs WHERE object_id = $1 ORDER BY created_at", [ids[0]]);
    expect(rows.map((r) => `${r.action}:${r.from_status ?? "-"}>${r.to_status}`)).toEqual([
      "appointment.create_online:->WAITING", "queue.check_in:WAITING>WAITING", "queue.call:WAITING>CALLED",
      "queue.skip:CALLED>WAITING", "queue.return:WAITING>WAITING", "queue.call:WAITING>CALLED",
      "queue.recall:CALLED>CALLED", "queue.no_show:CALLED>NO_SHOW",
    ]);
    const sent = await pool.query("SELECT kind, sequence FROM notifications WHERE queue_record_id = $1 ORDER BY created_at, sequence", [ids[0]]);
    expect(sent.rows.filter((r) => r.kind === "CALLED").map((r) => r.sequence)).toEqual([1, 2, 3]);
    expect(sent.rows.map((r) => r.kind)).toEqual(expect.arrayContaining(["RESERVED", "SKIPPED", "NO_SHOW"]));
  });

  it("sesi kedua dokter yang sama menunggu sampai sesi pertamanya kosong", async () => {
    const { s, ids, next } = await scenarioInProgress(1);
    const second = await addSession(pool, s, { startsIn: 70 });
    await run(registerWalkIn, s.actors.RECEPTIONIST, { sessionId: second, patient: { name: "Fiktif", phone: "081200000000" } });
    await pool.query("UPDATE queue_records SET is_present = true, checked_in_at = now() WHERE practice_session_id = $1", [second]);
    await run(checkIn, s.actors.RECEPTIONIST, { recordId: ids[0]! });
    await next();
    await run(startConsultation, s.actors.DOCTOR, { recordId: ids[0]! });
    const callSecond = () => run(callNext, s.actors.DOCTOR, { sessionId: second });
    await expect(callSecond()).rejects.toMatchObject({ code: "EARLIER_SESSION_BUSY" });
    await run(finishConsultation, s.actors.DOCTOR, { recordId: ids[0]! });
    expect(await callSecond()).toBe("A-001");
  });

  it("mengirim notifikasi giliran mendekat sekali, saat tinggal 3 orang di depan", async () => {
    const { s, ids, next } = await scenarioInProgress(6);
    for (const recordId of ids) await run(checkIn, s.actors.RECEPTIONIST, { recordId });
    const near = async () => (await pool.query(
      `SELECT q.number FROM notifications n JOIN queue_records q ON q.id = n.queue_record_id
       WHERE n.clinic_id = $1 AND n.kind = 'NEAR_TURN' ORDER BY q.number`, [s.clinicId])).rows.map((r) => r.number);
    await next();
    expect(await near()).toEqual([2, 3, 4]);
    await run(startConsultation, s.actors.DOCTOR, { recordId: ids[0]! });
    await run(finishConsultation, s.actors.DOCTOR, { recordId: ids[0]! });
    expect(await near()).toEqual([2, 3, 4, 5]);
  });
});

describe("ketidakhadiran dan blokir online", () => {
  const profile = async (s: Scenario) =>
    (await pool.query("SELECT online_blocked_until, strikes_counted_from FROM patient_profiles WHERE id = $1", [s.patients[0]!.id])).rows[0];
  const noShow = async (s: Scenario) => {
    const recordId = await book(db, s);
    await putInto(pool, recordId, "RECALLED");
    await run(markNoShow, s.actors.RECEPTIONIST, { recordId });
    return recordId;
  };

  it("memblokir 14 hari setelah tiga kali, tetapi resepsionis tetap bisa mendaftarkan", async () => {
    const s = await createScenario(pool);
    await addStrikes(s, [5, 20]);
    const kept = await book(db, s, 0, await addSession(pool, s, { startsIn: 24 * 60 }));
    await noShow(s);

    const { online_blocked_until: until, strikes_counted_from: from } = await profile(s);
    expect(until - from).toBe(14 * 24 * 3_600_000);
    expect(Math.abs(Date.now() - from)).toBeLessThan(60_000);
    const other = await addSession(pool, s, { startsIn: 2 * 24 * 60 });
    await expect(run(bookOnline, s.actors.PATIENT, { sessionId: other })).rejects.toMatchObject({ code: "PATIENT_BLOCKED", details: { until } });
    // Reservasi yang sudah ada tetap berlaku.
    expect((await getRecord(pool, kept)).status).toBe("WAITING");

    const [found] = await searchPatients(db, s.actors.RECEPTIONIST, "Pasien Fiktif");
    expect(found).toMatchObject({ id: s.patients[0]!.id, blockedUntil: until });
    const walkIn = await run(registerWalkIn, s.actors.RECEPTIONIST, { sessionId: other, patient: { patientId: found!.id } });
    expect(walkIn.number).toBe("A-001");

    const log = await pool.query("SELECT details FROM activity_logs WHERE clinic_id = $1 AND action = 'patient.block_online'", [s.clinicId]);
    expect(log.rows).toEqual([{ details: expect.objectContaining({ previousCountedFrom: null, previousBlockedUntil: null }) }]);

    await pool.query("UPDATE patient_profiles SET online_blocked_until = clock_timestamp() WHERE id = $1", [s.patients[0]!.id]);
    const third = await addSession(pool, s, { startsIn: 3 * 24 * 60 });
    await run(bookOnline, s.actors.PATIENT, { sessionId: third });
  });

  it("menghitung dari nol setelah blokir dimulai", async () => {
    const s = await createScenario(pool);
    await addStrikes(s, [3, 4, 5]);
    await pool.query("UPDATE patient_profiles SET strikes_counted_from = clock_timestamp() WHERE id = $1", [s.patients[0]!.id]);
    await noShow(s);
    expect((await profile(s)).online_blocked_until).toBeNull();
  });

  it.each([
    ["catatan pertama 30 hari yang lalu", async (s: Scenario) => addStrikes(s, [10, 30])],
    ["catatan yang dibatalkan admin", async (s: Scenario) => {
      await addStrikes(s, [1, 2]);
      await pool.query("UPDATE queue_records SET strike_voided_at = now() WHERE clinic_id = $1 AND number = 1", [s.clinicId]);
    }],
    ["ketidakhadiran walk-in", async (s: Scenario) => {
      await addStrikes(s, [1, 2]);
      await pool.query("UPDATE appointments SET source = 'WALK_IN' WHERE clinic_id = $1", [s.clinicId]);
    }],
  ])("tidak memblokir karena %s", async (_, prepare) => {
    const s = await createScenario(pool);
    await prepare(s);
    await noShow(s);
    expect((await profile(s)).online_blocked_until).toBeNull();
  });

  it("walk-in ketiga yang tidak hadir tidak memicu blokir, dan satu sesi dihitung sekali", async () => {
    const s = await createScenario(pool);
    await addStrikes(s, [1]);
    await noShow(s);
    const patient = { patientId: s.patients[0]!.id };
    for (let i = 0; i < 2; i++) {
      const { recordId } = await run(registerWalkIn, s.actors.RECEPTIONIST, { sessionId: s.sessionId, patient });
      await putInto(pool, recordId, "RECALLED");
      await run(markNoShow, s.actors.RECEPTIONIST, { recordId });
    }
    expect((await profile(s)).online_blocked_until).toBeNull();
  });

  it("tetap memblokir saat dua sesi menandai pasien yang sama bersamaan", async () => {
    const s = await createScenario(pool);
    await addStrikes(s, [1]);
    const sessions = [s.sessionId, await addSession(pool, s, { startsIn: 24 * 60 })];
    const records = [];
    for (const sessionId of sessions) records.push(await book(db, s, 0, sessionId));
    for (const recordId of records) await putInto(pool, recordId, "RECALLED");
    const { failed } = await outcomes(records.map((recordId) => run(markNoShow, s.actors.RECEPTIONIST, { recordId })));
    expect(failed).toEqual([]);
    expect((await profile(s)).online_blocked_until).not.toBeNull();
  });
});

describe("penutupan sesi", () => {
  it("setiap nomor ditinjau satu per satu sebelum sesi bisa selesai", async () => {
    const s = await createScenario(pool, { patients: 4 });
    const states = ["WAITING", "PRESENT", "SKIPPED", "IN_CONSULTATION"] as const;
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) ids.push(await book(db, s, i));
    for (let i = 0; i < 4; i++) await putInto(pool, ids[i]!, states[i]!);
    const review = (index: number, expected: "NO_SHOW" | "CANCELLED") => run(reviewRecord, s.actors.RECEPTIONIST, { recordId: ids[index]!, expected });

    await expect(review(0, "NO_SHOW")).rejects.toMatchObject({ code: "SESSION_NOT_ACTIVE" });
    await run(closeRegistration, s.actors.RECEPTIONIST, { sessionId: s.sessionId });
    await expect(run(completeSession, s.actors.RECEPTIONIST, { sessionId: s.sessionId })).rejects.toMatchObject({ code: "STILL_ACTIVE" });
    await expect(review(0, "CANCELLED")).rejects.toMatchObject({ code: "STATUS_CHANGED" });
    await expect(review(3, "NO_SHOW")).rejects.toMatchObject({ code: "STATUS_CHANGED" });
    await review(0, "NO_SHOW");
    await review(1, "CANCELLED");
    await review(2, "NO_SHOW");
    await expect(run(completeSession, s.actors.RECEPTIONIST, { sessionId: s.sessionId })).rejects.toMatchObject({ code: "STILL_ACTIVE" });
    await run(finishConsultation, s.actors.DOCTOR, { recordId: ids[3]! });
    await run(completeSession, s.actors.RECEPTIONIST, { sessionId: s.sessionId });

    const { rows } = await pool.query("SELECT cancelled_by FROM appointments a JOIN queue_records q ON q.appointment_id = a.id WHERE q.id = $1", [ids[1]]);
    expect(rows[0].cancelled_by).toBe("CLINIC");
    expect(await getSession(pool, s.sessionId)).toMatchObject({ status: "COMPLETED", booked_count: 1, actual_count: 1 });
    await expect(run(callNext, s.actors.DOCTOR, { sessionId: s.sessionId })).rejects.toMatchObject({ code: "SESSION_NOT_ACTIVE" });
  });

  it("pembatalan sesi membatalkan semua nomor kecuali yang sedang konsultasi", async () => {
    const s = await createScenario(pool, { patients: 4 });
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) ids.push(await book(db, s, i));
    await putInto(pool, ids[0]!, "IN_CONSULTATION");
    await putInto(pool, ids[1]!, "CALLED");
    await putInto(pool, ids[2]!, "NO_SHOW");
    await expect(run(cancelSession, s.actors.ADMIN, { sessionId: s.sessionId, reason: " " })).rejects.toThrow("wajib beralasan");
    await run(cancelSession, s.actors.ADMIN, { sessionId: s.sessionId, reason: "Dokter sakit" });
    const statuses = [];
    for (const id of ids) statuses.push((await getRecord(pool, id)).status);
    expect(statuses).toEqual(["IN_CONSULTATION", "CANCELLED", "NO_SHOW", "CANCELLED"]);
    await run(finishConsultation, s.actors.DOCTOR, { recordId: ids[0]! });
    await expect(run(cancelSession, s.actors.ADMIN, { sessionId: s.sessionId, reason: "Lagi" })).rejects.toMatchObject({ code: "STATUS_CHANGED" });
  });

  it("sesi yang terlupakan masuk Perlu Ditinjau tanpa mengubah pasien", async () => {
    const s = await createScenario(pool);
    const recordId = await book(db, s);
    await shiftSession(pool, s.sessionId, -2 * 24 * 60);
    const today = await createScenario(pool, { startsIn: -30, duration: 10 });
    const demo = await createScenario(pool, { clinic: { created_at: new Date(), demo_expires_at: new Date(Date.now() + 3_600_000) } });
    await shiftSession(pool, demo.sessionId, -2 * 24 * 60);

    await closeForgottenSessions(db);
    expect(await getSession(pool, s.sessionId)).toMatchObject({ status: "REGISTRATION_CLOSED" });
    expect(await getRecord(pool, recordId)).toMatchObject({ status: "WAITING", finished_at: null });
    expect(await listSessionsNeedingReview(db, s.actors.RECEPTIONIST)).toEqual([expect.objectContaining({ id: s.sessionId, activeCount: 1 })]);
    expect((await getSession(pool, demo.sessionId)).status).toBe("OPEN");
    // Sesi hari ini belum terlupakan, kecuali harinya memang sudah berganti sejak ia berakhir.
    const { rows } = await pool.query(
      "SELECT (ends_at AT TIME ZONE 'Asia/Jakarta')::date = (now() AT TIME ZONE 'Asia/Jakarta')::date AS same_day FROM practice_sessions WHERE id = $1", [today.sessionId]);
    expect((await getSession(pool, today.sessionId)).status).toBe(rows[0].same_day ? "OPEN" : "REGISTRATION_CLOSED");
    const log = await pool.query("SELECT actor_user_id, to_status FROM activity_logs WHERE object_id = $1", [s.sessionId]);
    expect(log.rows).toEqual([{ actor_user_id: null, to_status: "REGISTRATION_CLOSED" }]);
    expect(await closeForgottenSessions(db)).toBe(0);
  });
});

describe("sesi dari jadwal mingguan", () => {
  it("dibuat sekali untuk 8 hari, walaupun diminta serentak", async () => {
    const s = await createScenario(pool, { startsIn: 20 * 24 * 60 });
    for (let day = 1; day <= 7; day++) {
      await insert(pool, "doctor_schedules", {
        clinic_id: s.clinicId, doctor_id: s.doctorId, room_id: s.roomId, day_of_week: day, slot: "EVENING",
        start_minute: 1435, end_minute: 1440, quota: 7,
      });
    }
    await pool.query("DELETE FROM practice_sessions WHERE clinic_id = $1", [s.clinicId]);
    const made = await Promise.all(Array.from({ length: 5 }, () => ensureUpcomingSessions(db, s.clinicId)));
    expect(made.reduce((a, b) => a + b, 0)).toBe(8);
    const { rows } = await pool.query(
      `SELECT session_date - (now() AT TIME ZONE 'Asia/Jakarta')::date AS ahead, quota,
              to_char(starts_at AT TIME ZONE 'Asia/Jakarta', 'HH24:MI') AS start
       FROM practice_sessions WHERE clinic_id = $1 ORDER BY session_date`, [s.clinicId]);
    expect(rows).toEqual(Array.from({ length: 8 }, (_, ahead) => ({ ahead, quota: 7, start: "23:55" })));
  });
});

describe("activity log konsisten dengan data", () => {
  it("setelah 400 tindakan acak dari banyak pelaku", async () => {
    let seed = 42;
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
    const s = await createScenario(pool, { quota: 15, patients: 40 });
    const ids: string[] = [];
    let accepted = 0;
    let bookings = 0;
    await shiftSession(pool, s.sessionId, -100);
    for (let i = 0; i < 400; i++) {
      const recordId = ids[random(Math.max(1, ids.length))];
      const staff = random(2) ? s.actors.RECEPTIONIST : s.actors.ADMIN;
      const step = random(9);
      const job: (() => Promise<unknown>) | null =
        step < 2 && bookings < 40 ? () => book(db, s, bookings++).then((id) => ids.push(id))
        : !recordId ? null
        : step === 2 ? () => run(checkIn, staff, { recordId })
        : step === 3 ? () => run(callNext, s.actors.DOCTOR, { sessionId: s.sessionId })
        : step === 4 ? () => run(startConsultation, s.actors.DOCTOR, { recordId })
        : step === 5 ? () => run(finishConsultation, s.actors.DOCTOR, { recordId })
        : step === 6 ? async () => { await pool.query("UPDATE queue_records SET called_at = called_at - interval '3 minutes' WHERE id = $1 AND called_at IS NOT NULL", [recordId]); return run(random(2) ? skip : recall, staff, { recordId }); }
        : step === 7 ? () => run(markNoShow, staff, { recordId })
        : () => run(cancelAppointment, staff, { recordId, reason: "Uji" });
      if (!job) continue;
      try { await job(); accepted++; } catch (error) { expect(error).toMatchObject({ name: "RuleError" }); }
    }
    expect(accepted).toBeGreaterThan(60);

    // Riwayat setiap nomor harus bersambung, dan berakhir pada status yang tersimpan.
    const { rows } = await pool.query(
      `SELECT q.id, q.status, array_agg(l.from_status ORDER BY l.created_at) AS froms, array_agg(l.to_status ORDER BY l.created_at) AS tos
       FROM queue_records q JOIN activity_logs l ON l.object_id = q.id WHERE q.clinic_id = $1 GROUP BY q.id`, [s.clinicId]);
    expect(rows).toHaveLength(ids.length);
    for (const row of rows) {
      expect(row.froms).toEqual([null, ...row.tos.slice(0, -1)]);
      expect(row.tos.at(-1)).toBe(row.status);
    }
    const session = await getSession(pool, s.sessionId);
    expect(session.booked_count).toBe(session.actual_count);
  });
});
