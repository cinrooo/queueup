import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { getTestDatabaseUrl } from "./test-database-url";

// Semua nama, email, dan nomor telepon di sini fiktif.

export type Queryable = Pick<Pool | PoolClient, "query">;

export function createPool(max = 10) {
  return new Pool({ connectionString: getTestDatabaseUrl(), max });
}

export async function insert(db: Queryable, table: string, row: Record<string, unknown>): Promise<string> {
  const columns = Object.keys(row);
  const { rows } = await db.query(
    `INSERT INTO ${table} (${columns.join(", ")})
     VALUES (${columns.map((_, index) => `$${index + 1}`).join(", ")}) RETURNING id`,
    Object.values(row),
  );
  return rows[0].id;
}

export async function createUser(db: Queryable, clinicId: string, role = "PATIENT") {
  return insert(db, "users", {
    clinic_id: clinicId,
    name: "Orang Fiktif",
    email: `${randomUUID()}@contoh.test`,
    role,
  });
}

export async function createPatient(db: Queryable, clinicId: string) {
  const userId = await createUser(db, clinicId);
  const id = await insert(db, "patient_profiles", {
    clinic_id: clinicId,
    user_id: userId,
    name: "Pasien Fiktif",
    phone: "080000000000",
  });
  return { id, userId };
}

export type Clinic = Awaited<ReturnType<typeof createClinic>>;

/** Klinik kecil dengan satu dokter dan satu sesi. Setiap pengujian membuat kliniknya sendiri. */
export async function createClinic(
  db: Queryable,
  options: { quota?: number; patients?: number; clinic?: Record<string, unknown> } = {},
) {
  const clinicId = await insert(db, "clinics", { name: "Klinik Fiktif", ...options.clinic });
  const receptionistId = await createUser(db, clinicId, "RECEPTIONIST");
  const doctorUserId = await createUser(db, clinicId, "DOCTOR");
  const specializationId = await insert(db, "specializations", { clinic_id: clinicId, name: "Umum" });
  const roomId = await insert(db, "rooms", { clinic_id: clinicId, name: "Ruang 1" });
  const doctorId = await insert(db, "doctors", {
    clinic_id: clinicId,
    user_id: doctorUserId,
    specialization_id: specializationId,
    queue_letter: "A",
  });
  const sessionId = await insert(db, "practice_sessions", {
    clinic_id: clinicId,
    doctor_id: doctorId,
    room_id: roomId,
    session_date: "2027-01-04",
    slot: "MORNING",
    starts_at: "2027-01-04T08:00:00+07:00",
    ends_at: "2027-01-04T11:00:00+07:00",
    quota: options.quota ?? 12,
  });
  const patients = [];
  for (let index = 0; index < (options.patients ?? 1); index++) {
    patients.push(await createPatient(db, clinicId));
  }
  return { clinicId, receptionistId, doctorUserId, specializationId, roomId, doctorId, sessionId, patients };
}

export async function inTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/** Perintah pengambilan nomor persis seperti di bagian 4 dokumen rancangan. */
export async function takeNumber(db: Queryable, sessionId: string): Promise<number | null> {
  const { rows } = await db.query(
    `UPDATE practice_sessions
     SET last_number = last_number + 1
     WHERE id = $1 AND status = 'OPEN' AND booked_count < quota + extra_quota
     RETURNING last_number`,
    [sessionId],
  );
  return rows[0]?.last_number ?? null;
}

export const BOOKING_STEPS = ["number", "appointment", "queue_record", "notification", "activity_log"] as const;
export type BookingStep = (typeof BOOKING_STEPS)[number];

/**
 * Urutan SQL minimum untuk menguji database. Ini BUKAN layanan reservasi:
 * aturan waktu, izin, dan blokir belum ada dan dikerjakan di tahap reservasi.
 */
export async function rawBooking(
  db: Queryable,
  clinic: Pick<Clinic, "clinicId" | "sessionId">,
  patient: { id: string; userId: string },
  failAfter?: BookingStep,
) {
  const done = (step: BookingStep) => {
    if (step === failAfter) throw new Error(`sengaja gagal setelah ${step}`);
  };
  const number = await takeNumber(db, clinic.sessionId);
  if (number === null) return null;
  done("number");
  const appointmentId = await insert(db, "appointments", {
    clinic_id: clinic.clinicId,
    patient_id: patient.id,
    practice_session_id: clinic.sessionId,
    source: "ONLINE",
    created_by_id: patient.userId,
  });
  done("appointment");
  const id = await insert(db, "queue_records", {
    clinic_id: clinic.clinicId,
    appointment_id: appointmentId,
    practice_session_id: clinic.sessionId,
    patient_id: patient.id,
    number,
  });
  done("queue_record");
  await insert(db, "notifications", {
    clinic_id: clinic.clinicId,
    user_id: patient.userId,
    queue_record_id: id,
    kind: "RESERVED",
  });
  done("notification");
  await insert(db, "activity_logs", {
    clinic_id: clinic.clinicId,
    actor_user_id: patient.userId,
    actor_role: "PATIENT",
    action: "appointment.create",
    object_type: "queue_record",
    object_id: id,
    to_status: "WAITING",
  });
  done("activity_log");
  return { id, number, appointmentId };
}

const TRANSITIONS = {
  CHECK_IN: "is_present = true, checked_in_at = now()",
  CALL: "status = 'CALLED', call_count = 1, called_at = now()",
  SKIP: "status = 'WAITING', is_present = false, skip_count = skip_count + 1",
  START: "status = 'IN_CONSULTATION', started_at = now()",
  FINISH: "status = 'COMPLETED', finished_at = now()",
  CANCEL: "status = 'CANCELLED'",
  NO_SHOW: "status = 'NO_SHOW'",
} as const;

export async function change(db: Queryable, queueId: string, ...steps: (keyof typeof TRANSITIONS)[]) {
  for (const step of steps) {
    await db.query(`UPDATE queue_records SET ${TRANSITIONS[step]} WHERE id = $1`, [queueId]);
  }
}

export async function getSession(db: Queryable, sessionId: string) {
  const { rows } = await db.query(
    `SELECT s.booked_count, s.last_number, s.status,
            (SELECT count(*)::int FROM queue_records q
             WHERE q.practice_session_id = s.id AND q.status NOT IN ('CANCELLED', 'NO_SHOW')) AS actual_count
     FROM practice_sessions s WHERE s.id = $1`,
    [sessionId],
  );
  return rows[0] as { booked_count: number; last_number: number; status: string; actual_count: number };
}

export async function countRows(db: Queryable, clinicId: string) {
  const counts: Record<string, number> = {};
  for (const table of ["appointments", "queue_records", "notifications", "activity_logs"]) {
    const { rows } = await db.query(`SELECT count(*)::int AS n FROM ${table} WHERE clinic_id = $1`, [clinicId]);
    counts[table] = rows[0].n;
  }
  return counts;
}
