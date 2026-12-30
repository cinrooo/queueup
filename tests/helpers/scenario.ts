import type { Pool } from "pg";
import type { PrismaClient, QueueStatus, SessionStatus, UserRole } from "@/generated/prisma/client";
import { wibDate } from "@/lib/rules/time";
import type { Actor } from "@/server/policies/authorize";
import type { Tx } from "@/server/services/locks";
import { bookOnline } from "@/server/services/reservations";
import { createClinic, createPatient, insert } from "./fixtures";

const MINUTE = 60_000;

/** Klinik dengan satu sesi yang waktunya relatif terhadap sekarang, dan pelaku untuk tiap peran. */
export async function createScenario(
  pool: Pool,
  options: { quota?: number; patients?: number; startsIn?: number; duration?: number; clinic?: Record<string, unknown> } = {},
) {
  const base = await createClinic(pool, { patients: 0, clinic: options.clinic });
  // Sesi bawaan createClinic bertanggal tetap, jadi tidak dipakai di sini.
  await pool.query("UPDATE practice_sessions SET status = 'CANCELLED' WHERE id = $1", [base.sessionId]);
  const adminId = await insert(pool, "users", {
    clinic_id: base.clinicId, name: "Admin Fiktif", email: `${crypto.randomUUID()}@contoh.test`, role: "ADMIN",
  });
  const actor = (userId: string, role: UserRole): Actor => ({ userId, role, clinicId: base.clinicId, name: "Fiktif" });
  const sessionId = await addSession(pool, base, options);
  const patients = [];
  for (let index = 0; index < (options.patients ?? 1); index++) {
    const patient = await createPatient(pool, base.clinicId);
    patients.push({ ...patient, actor: actor(patient.userId, "PATIENT") });
  }
  return {
    ...base,
    sessionId,
    patients,
    actors: {
      PATIENT: patients[0]?.actor ?? actor(base.receptionistId, "PATIENT"),
      DOCTOR: actor(base.doctorUserId, "DOCTOR"),
      RECEPTIONIST: actor(base.receptionistId, "RECEPTIONIST"),
      ADMIN: actor(adminId, "ADMIN"),
    } satisfies Record<UserRole, Actor>,
  };
}
export type Scenario = Awaited<ReturnType<typeof createScenario>>;

let nextSlot = 0;

/** startsIn dan duration dalam menit. */
export async function addSession(
  pool: Pool,
  base: { clinicId: string; doctorId: string; roomId: string },
  options: { startsIn?: number; duration?: number; quota?: number } = {},
) {
  const { rows } = await pool.query("SELECT clock_timestamp() AS now");
  const startsAt = new Date(rows[0].now.getTime() + (options.startsIn ?? 180) * MINUTE);
  const row = {
    clinic_id: base.clinicId, doctor_id: base.doctorId, room_id: base.roomId,
    session_date: wibDate(startsAt), starts_at: startsAt,
    ends_at: new Date(startsAt.getTime() + (options.duration ?? 60) * MINUTE),
    quota: options.quota ?? 12,
  };
  const slots = ["MORNING", "AFTERNOON", "EVENING"];
  for (let attempt = 0; ; attempt++) {
    try {
      return await insert(pool, "practice_sessions", { ...row, slot: slots[nextSlot++ % 3] });
    } catch (error) {
      if (attempt === 3 || (error as { code?: string }).code !== "23505") throw error;
    }
  }
}

/** Menggeser waktu yang tersimpan, karena jam database sendiri tidak bisa dipalsukan. */
export const shiftSession = (pool: Pool, sessionId: string, minutes: number) =>
  pool.query(
    `UPDATE practice_sessions SET starts_at = starts_at + make_interval(mins => $2), ends_at = ends_at + make_interval(mins => $2),
       session_date = ((starts_at + make_interval(mins => $2)) AT TIME ZONE 'Asia/Jakarta')::date WHERE id = $1`,
    [sessionId, minutes]);

export const ageCall = (pool: Pool, recordId: string, seconds = 121) =>
  pool.query("UPDATE queue_records SET called_at = called_at - make_interval(secs => $2) WHERE id = $1", [recordId, seconds]);

export const setSession = (pool: Pool, sessionId: string, status: SessionStatus) =>
  pool.query("UPDATE practice_sessions SET status = $2::session_status WHERE id = $1", [sessionId, status]);

export const book = async (db: PrismaClient, scenario: Scenario, index = 0, sessionId = scenario.sessionId) =>
  (await db.$transaction((tx) => bookOnline(tx, scenario.patients[index]!.actor, { sessionId }))).recordId;

/** Menempatkan nomor langsung pada keadaan tertentu, tanpa lewat layanan. */
export async function putInto(pool: Pool, recordId: string, state: QueueStatus | "PRESENT" | "SKIPPED" | "RECALLED") {
  const present = "is_present = true, checked_in_at = clock_timestamp()";
  const called = `${present}, status = 'CALLED', call_count = 1, called_at = clock_timestamp() - interval '3 minutes'`;
  const sql: Record<typeof state, string | null> = {
    WAITING: null,
    PRESENT: present,
    SKIPPED: "is_present = false, checked_in_at = clock_timestamp(), skip_count = 1",
    CALLED: called,
    RECALLED: called.replace("call_count = 1", "call_count = 2"),
    IN_CONSULTATION: `${called.replace("CALLED", "IN_CONSULTATION")}, started_at = clock_timestamp()`,
    COMPLETED: `${called.replace("CALLED", "COMPLETED")}, started_at = clock_timestamp(), finished_at = clock_timestamp()`,
    CANCELLED: "status = 'CANCELLED', finished_at = clock_timestamp()",
    NO_SHOW: "status = 'NO_SHOW', finished_at = clock_timestamp()",
  };
  if (sql[state]) await pool.query(`UPDATE queue_records SET ${sql[state]} WHERE id = $1`, [recordId]);
}

export const getRecord = async (pool: Pool, recordId: string) =>
  (await pool.query("SELECT * FROM queue_records WHERE id = $1", [recordId])).rows[0];

/** Seluruh isi klinik yang bisa berubah oleh layanan, untuk dibandingkan sebelum dan sesudah. */
export async function snapshot(pool: Pool, clinicId: string) {
  const result: Record<string, unknown[]> = {};
  for (const table of ["patient_profiles", "practice_sessions", "appointments", "queue_records", "notifications", "activity_logs"]) {
    result[table] = (await pool.query(`SELECT * FROM ${table} WHERE clinic_id = $1 ORDER BY id`, [clinicId])).rows;
  }
  return result;
}

/** Transaksi yang gagal tepat sebelum panggilan database ke-n. */
export function failingTx(tx: Tx, failAt: number): Tx {
  let calls = 0;
  const guard = <A extends unknown[], R>(fn: (...args: A) => R, self: unknown) => (...args: A) => {
    if (++calls === failAt) throw new Error("sengaja gagal");
    return fn.apply(self, args);
  };
  return new Proxy(tx, {
    get(target, key) {
      const value = Reflect.get(target, key) as unknown;
      if (typeof value === "function") return guard(value as (...args: unknown[]) => unknown, target);
      if (typeof value !== "object" || value === null) return value;
      return new Proxy(value, {
        get(model, method) {
          const fn = Reflect.get(model, method) as unknown;
          return typeof fn === "function" ? guard(fn as (...args: unknown[]) => unknown, model) : fn;
        },
      });
    },
  });
}
