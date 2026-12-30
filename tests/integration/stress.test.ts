import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { getDb } from "@/server/db";
import type { Tx } from "@/server/services/locks";
import { callNext, checkIn, finishConsultation, markNoShow, skip, startConsultation } from "@/server/services/queue";
import { bookOnline, cancelAppointment, registerWalkIn } from "@/server/services/reservations";
import { updateSchedule } from "@/server/services/schedules";
import { updateDoctor } from "@/server/services/doctors";
import { RuleError } from "@/server/services/errors";
import { addQuota, ensureUpcomingSessions, setCapacity } from "@/server/services/sessions";
import { setAccountActive } from "@/server/services/staff";
import { voidStrike } from "@/server/services/strikes";
import { AccessError } from "@/server/auth/errors";
import { createPool, insert } from "../helpers/fixtures";
import { createScenario } from "../helpers/scenario";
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

/** Tindakannya tetap untuk satu benih, tetapi urutan selesainya bergantung pada PostgreSQL. */
function randomFrom(seed: number) {
  let state = seed;
  return (max: number) => (state = (state * 48271) % 2147483647) % max;
}

it.each([11, 222, 3333, 44444])("600 tindakan acak dari semua peran sekaligus tetap menjaga setiap jaminan (benih %i)", async (seed) => {
  const random = randomFrom(seed);
  const s = await createScenario(pool, { patients: 12, startsIn: 200, quota: 15 });
  // Dua hari lagi, supaya jadwal ini tidak pernah menyentuh sesi hari ini yang sedang diuji.
  const { rows: [soon] } = await pool.query("SELECT extract(isodow FROM (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date + 2)::int AS day");
  const scheduleId = await insert(pool, "doctor_schedules", {
    clinic_id: s.clinicId, doctor_id: s.doctorId, room_id: s.roomId, day_of_week: soon.day, slot: "MORNING", start_minute: 480, end_minute: 660, quota: 5,
  });
  const { ADMIN, DOCTOR, RECEPTIONIST } = s.actors;
  const { sessionId } = s;
  const anyRecord = async (tx: Tx) => {
    const rows = await tx.queueRecord.findMany({ where: { practiceSessionId: sessionId }, orderBy: { number: "desc" }, take: 6, select: { id: true } });
    return rows[random(Math.max(1, rows.length))]?.id ?? crypto.randomUUID();
  };
  const actions: ((tx: Tx, id: string) => Promise<unknown>)[] = [
    (tx) => bookOnline(tx, s.patients[random(12)]!.actor, { sessionId }),
    (tx) => bookOnline(tx, s.patients[random(12)]!.actor, { sessionId }),
    (tx) => registerWalkIn(tx, RECEPTIONIST, { sessionId, patient: { patientId: s.patients[random(12)]!.id } }),
    (tx, recordId) => cancelAppointment(tx, RECEPTIONIST, { recordId, reason: "Uji" }),
    (tx, recordId) => checkIn(tx, RECEPTIONIST, { recordId }),
    (tx) => callNext(tx, DOCTOR, { sessionId }),
    (tx) => callNext(tx, RECEPTIONIST, { sessionId }),
    (tx, recordId) => startConsultation(tx, DOCTOR, { recordId }),
    (tx, recordId) => finishConsultation(tx, DOCTOR, { recordId }),
    (tx, recordId) => skip(tx, RECEPTIONIST, { recordId }),
    (tx, recordId) => markNoShow(tx, RECEPTIONIST, { recordId }),
    (tx, recordId) => voidStrike(tx, ADMIN, { recordId, reason: "Uji" }),
    (tx) => addQuota(tx, RECEPTIONIST, { sessionId, amount: 1, reason: "Uji", expectedCapacity: 15 + random(4) }),
    (tx) => setCapacity(tx, ADMIN, { sessionId, capacity: 8 + random(12), reason: "Uji", expectedCapacity: 15 + random(4) }),
    (tx) => updateSchedule(tx, ADMIN, { scheduleId, roomId: s.roomId, startMinute: 480 + random(30), endMinute: 660, quota: 5 + random(5) }),
    (tx) => updateDoctor(tx, ADMIN, { doctorId: s.doctorId, name: "dr. Fiktif", specializationId: s.specializationId, queueLetter: "A", consultMinutes: 10 + random(20), photo: null }),
    (tx) => setAccountActive(tx, ADMIN, { userId: s.patients[random(12)]!.userId, active: random(3) > 0 }),
  ];
  const unexpected: string[] = [];
  let succeeded = 0;
  const once = async () => {
    const action = actions[random(actions.length)]!;
    try {
      await db.$transaction(async (tx) => action(tx, await anyRecord(tx)));
      succeeded++;
    } catch (error) {
      if (!(error instanceof RuleError) && !(error instanceof AccessError)) unexpected.push(String(error));
    }
  };
  for (let round = 0; round < 60; round++) {
    await Promise.all([...Array.from({ length: 10 }, once), ...(round % 10 ? [] : [ensureUpcomingSessions(db, s.clinicId)])]);
    // Batas dua menit dilewati, supaya lewati dan tidak hadir juga ikut teruji.
    if (round % 3 === 0) await pool.query("UPDATE queue_records SET called_at = called_at - interval '3 minutes', call_count = 2 WHERE practice_session_id = $1 AND status = 'CALLED'", [sessionId]);
  }

  expect(unexpected).toEqual([]);
  expect(succeeded).toBeGreaterThan(50);
  const { rows: [state] } = await pool.query(
    `SELECT s.booked_count <= s.quota + s.extra_quota AS within, s.booked_count = count(q.id) FILTER (WHERE q.status NOT IN ('CANCELLED', 'NO_SHOW')) AS exact,
            s.last_number = count(q.id) AS "noGap", count(q.id) = count(DISTINCT q.number) AS "unique",
            count(q.id) FILTER (WHERE q.status = 'CALLED') <= 1 AS "oneCalled", count(q.id) FILTER (WHERE q.status = 'IN_CONSULTATION') <= 1 AS "oneConsulting"
     FROM practice_sessions s LEFT JOIN queue_records q ON q.practice_session_id = s.id WHERE s.id = $1 GROUP BY s.id`, [sessionId]);
  expect(state).toEqual({ within: true, exact: true, noGap: true, unique: true, oneCalled: true, oneConsulting: true });
  const { rows: ghosts } = await pool.query(
    `SELECT 1 FROM queue_records q JOIN patient_profiles p ON p.id = q.patient_id JOIN users u ON u.id = p.user_id JOIN appointments a ON a.id = q.appointment_id
     WHERE q.clinic_id = $1 AND NOT u.is_active AND a.source = 'ONLINE' AND q.status IN ('WAITING', 'CALLED', 'IN_CONSULTATION')`, [s.clinicId]);
  expect(ghosts).toHaveLength(0);
}, 60_000);
