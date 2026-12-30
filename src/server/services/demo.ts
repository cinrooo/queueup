import "server-only";
import type { PrismaClient, SessionSlot, UserRole } from "@/generated/prisma/client";
import { DOCTOR_PHOTOS } from "@/lib/photos";
import { HOUR, MINUTE, wibDate } from "@/lib/rules/time";
import type { Actor } from "@/server/policies/authorize";
import { createAccount } from "./accounts";
import { addPastSessions } from "./demo-history";
import { RuleError } from "./errors";
import { databaseNow, type Tx } from "./locks";
import { callNext, checkIn, finishConsultation, startConsultation } from "./queue";
import { bookOnline, registerWalkIn } from "./reservations";

export const MAX_DEMOS = 100;
const IDLE_MINUTES = 15;
const LEASE_SECONDS = 20;
const MIN_STEP_SECONDS = 7;
const CONSULT_SECONDS = 25;

// Semua nama fiktif.
const ONLINE_PATIENTS = ["Bagas Pratama", "Citra Lestari", "Damar Wijaya", "Eka Puspita", "Fajar Nugroho", "Gita Maharani"];
const LATE_PATIENT = "Hana Kusuma";
const WALK_IN_PATIENTS = ["Indra Saputra", "Jihan Aulia", "Krisna Mahendra", "Laras Wening", "Made Wirawan", "Nadia Safitri", "Oki Setiawan", "Putri Anjani", "Rangga Permana", "Sekar Ayu"];
const phone = (index: number) => `0800000${String(index).padStart(4, "0")}`;

/** Alamat yang tidak pernah bisa menerima email, dan hanya berarti di dalam satu demo. */
export const demoEmail = (role: UserRole, clinicId: string) => `${role.toLowerCase()}@${clinicId}.demo.test`;

function slotAt(instant: Date): SessionSlot {
  const hour = Number(new Date(instant.getTime() + 7 * HOUR).toISOString().slice(11, 13));
  return hour < 12 ? "MORNING" : hour < 16 ? "AFTERNOON" : "EVENING";
}

/** Membuang demo kedaluwarsa, lalu yang menganggur bila tempatnya habis. */
async function makeRoom(tx: Tx) {
  await tx.$executeRaw`DELETE FROM clinics WHERE demo_expires_at <= clock_timestamp()`;
  const count = await tx.clinic.count({ where: { demoExpiresAt: { not: null } } });
  if (count < MAX_DEMOS) return;
  const [idle] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM clinics
    WHERE demo_expires_at IS NOT NULL
      AND demo_last_active_at < clock_timestamp() - make_interval(mins => ${IDLE_MINUTES}::int)
    ORDER BY created_at LIMIT 1 FOR UPDATE`;
  if (!idle) throw new RuleError("DEMO_FULL");
  await tx.$executeRaw`UPDATE clinics SET demo_expires_at = clock_timestamp() WHERE id = ${idle.id}::uuid`;
  await tx.$executeRaw`DELETE FROM clinics WHERE id = ${idle.id}::uuid`;
}

/**
 * Klinik salinan untuk satu pengunjung. Isinya dibuat lewat layanan yang sama dengan
 * tombol asli, dalam satu transaksi, jadi demo yang gagal dibuat tidak meninggalkan data.
 */
export async function createDemo(db: PrismaClient) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('queueup_demo'))`;
    await makeRoom(tx);
    const [clinic] = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO clinics (name, demo_expires_at, demo_last_active_at)
      VALUES ('Klinik Demo', now() + interval '2 hours', clock_timestamp()) RETURNING id`;
    const clinicId = clinic!.id;
    const now = await databaseNow(tx);

    const addUser = async (name: string, role: UserRole, email = `${crypto.randomUUID()}@${clinicId}.demo.test`) =>
      createAccount(tx, { clinicId, name, role, email, password: null });
    const asActor = (user: { id: string; name: string }, role: UserRole): Actor => ({ userId: user.id, clinicId, role, name: user.name });
    const addPatient = async (name: string, index: number, email?: string) => {
      const user = await addUser(name, "PATIENT", email);
      await tx.patientProfile.create({ data: { clinicId, userId: user.id, name, phone: phone(index) } });
      return asActor(user, "PATIENT");
    };

    const receptionist = asActor(await addUser("Rani (resepsionis)", "RECEPTIONIST", demoEmail("RECEPTIONIST", clinicId)), "RECEPTIONIST");
    const admin = await addUser("Adi (admin)", "ADMIN", demoEmail("ADMIN", clinicId));
    await tx.clinicStaff.createMany({
      data: [
        { clinicId, userId: receptionist.userId, position: "Resepsionis" },
        { clinicId, userId: admin.id, position: "Admin" },
      ],
    });

    const addDoctor = async (name: string, field: string, letter: string, room: string, photo: string, email?: string) => {
      const user = await addUser(name, "DOCTOR", email);
      await tx.user.update({ where: { id: user.id }, data: { image: photo } });
      const specialization = await tx.specialization.create({ data: { clinicId, name: field } });
      const { id: roomId } = await tx.room.create({ data: { clinicId, name: room } });
      const doctor = await tx.doctor.create({
        data: { clinicId, userId: user.id, specializationId: specialization.id, queueLetter: letter },
      });
      return { doctorId: doctor.id, roomId, actor: asActor(user, "DOCTOR") };
    };
    const general = await addDoctor("dr. Sari Melati", "Dokter umum", "A", "Ruang 1", DOCTOR_PHOTOS[0].value, demoEmail("DOCTOR", clinicId));
    const dentist = await addDoctor("drg. Bimo Aditya", "Dokter gigi", "B", "Ruang 2", DOCTOR_PHOTOS[1].value);

    await tx.clinicHour.createMany({
      data: [1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ clinicId, dayOfWeek, openMinute: 480, closeMinute: 1020 })),
    });
    await tx.clinicService.createMany({
      data: [
        { clinicId, name: "Konsultasi dokter umum", description: "Keluhan ringan dan kontrol rutin." },
        { clinicId, name: "Pemeriksaan gigi", description: "Pemeriksaan, pembersihan, dan penambalan." },
      ],
    });

    // Hari-hari berikutnya memakai jadwal mingguan biasa. Hari ini sudah diisi dua sesi di bawah.
    const today = new Date(`${wibDate(now)}T00:00:00Z`).getUTCDay() || 7;
    for (let day = 1; day <= 6; day++) {
      if (day === today) continue;
      await tx.doctorSchedule.createMany({
        data: [
          { clinicId, doctorId: general.doctorId, roomId: general.roomId, dayOfWeek: day, slot: "MORNING", startMinute: 480, endMinute: 660, quota: 12 },
          { clinicId, doctorId: dentist.doctorId, roomId: dentist.roomId, dayOfWeek: day, slot: "AFTERNOON", startMinute: 780, endMinute: 960, quota: 8 },
        ],
      });
    }

    await addPastSessions(tx, { clinicId, days: 14, patients: 30 });

    const addSession = async (doctor: typeof general, startsAt: Date, endsAt: Date, quota: number) =>
      tx.practiceSession.create({
        data: {
          clinicId, doctorId: doctor.doctorId, roomId: doctor.roomId, quota, startsAt, endsAt,
          sessionDate: new Date(`${wibDate(startsAt)}T00:00:00Z`), slot: slotAt(startsAt),
        },
      });
    const later = (ms: number) => new Date(now.getTime() + ms);
    await addSession(dentist, later(4 * HOUR), later(6 * HOUR), 8);

    // Reservasi online harus dibuat sebelum sesinya dimulai, jadi sesinya digeser setelah itu.
    const running = await addSession(general, later(3 * HOUR), later(6 * HOUR), 40);
    const { id: sessionId } = running;
    const booked: string[] = [];
    let index = 1;
    for (const name of ONLINE_PATIENTS) {
      booked.push((await bookOnline(tx, await addPatient(name, index++), { sessionId })).recordId);
    }
    const visitor = await addPatient("Tamu Demo", index++, demoEmail("PATIENT", clinicId));
    await bookOnline(tx, visitor, { sessionId });
    await bookOnline(tx, await addPatient(LATE_PATIENT, index++), { sessionId });
    const startsAt = later(-1 * HOUR);
    await tx.practiceSession.update({
      where: { id: sessionId },
      data: {
        startsAt, endsAt: later(2 * HOUR + 30 * MINUTE),
        sessionDate: new Date(`${wibDate(startsAt)}T00:00:00Z`), slot: slotAt(startsAt),
      },
    });

    for (const recordId of booked) await checkIn(tx, receptionist, { recordId });
    await registerWalkIn(tx, receptionist, { sessionId, patient: { name: WALK_IN_PATIENTS[0]!, phone: phone(index) } });
    for (const recordId of booked.slice(0, 3)) {
      await callNext(tx, general.actor, { sessionId });
      await startConsultation(tx, general.actor, { recordId });
      if (recordId !== booked[2]) await finishConsultation(tx, general.actor, { recordId });
    }
    return { clinicId, visitorUserId: visitor.userId };
  });
}

/** Akun untuk berganti peran. Hanya di dalam demo yang sama. */
export async function findDemoAccount(db: PrismaClient, actor: Pick<Actor, "clinicId">, role: UserRole) {
  return db.user.findFirst({
    where: { clinicId: actor.clinicId, role, email: demoEmail(role, actor.clinicId), clinic: { demoExpiresAt: { not: null } } },
  });
}

export async function getDemoExpiry(db: Pick<PrismaClient, "clinic">, actor: Actor): Promise<Date | null> {
  const clinic = await db.clinic.findUnique({ where: { id: actor.clinicId }, select: { demoExpiresAt: true } });
  return clinic?.demoExpiresAt ?? null;
}

type Waiting = { id: string; status: string; isPresent: boolean; skipCount: number; seconds: number; isVisitor: boolean };

/**
 * Satu detak dari tab demo: meminta atau memperpanjang giliran, lalu paling banyak satu
 * langkah antrean. Giliran dan langkahnya ada di transaksi yang sama, jadi tab yang
 * gilirannya habis tidak bisa mengubah apa pun walaupun permintaannya terlambat tiba.
 */
export async function demoTick(tx: Tx, actor: Actor, tabId: string): Promise<{ driving: boolean; step: string | null }> {
  const [lease] = await tx.$queryRaw<{ mayStep: boolean }[]>`
    UPDATE clinics
    SET demo_lease_holder = ${tabId}::uuid,
        demo_lease_until = clock_timestamp() + make_interval(secs => ${LEASE_SECONDS}::int),
        demo_last_active_at = clock_timestamp()
    WHERE id = ${actor.clinicId}::uuid AND demo_expires_at > clock_timestamp()
      AND (demo_lease_holder IS NULL OR demo_lease_holder = ${tabId}::uuid OR demo_lease_until <= clock_timestamp())
    RETURNING demo_last_tick_at IS NULL
              OR demo_last_tick_at <= clock_timestamp() - make_interval(secs => ${MIN_STEP_SECONDS}::int) AS "mayStep"`;
  if (!lease) return { driving: false, step: null };
  if (!lease.mayStep) return { driving: true, step: null };
  await tx.$executeRaw`UPDATE clinics SET demo_last_tick_at = clock_timestamp() WHERE id = ${actor.clinicId}::uuid`;

  try {
    return { driving: true, step: await advance(tx, actor.clinicId) };
  } catch (error) {
    // Pengunjung lebih dulu mengubah nomor yang sama. Langkah simulasi dilewati.
    if (error instanceof RuleError) return { driving: true, step: null };
    throw error;
  }
}

async function advance(tx: Tx, clinicId: string): Promise<string | null> {
  const [session] = await tx.$queryRaw<{ id: string; doctorUserId: string; freeSeats: number }[]>`
    SELECT s.id, d.user_id AS "doctorUserId", s.quota + s.extra_quota - s.booked_count AS "freeSeats"
    FROM practice_sessions s JOIN doctors d ON d.id = s.doctor_id
    WHERE s.clinic_id = ${clinicId}::uuid AND s.status = 'OPEN' AND s.starts_at <= clock_timestamp()
    ORDER BY s.starts_at LIMIT 1 FOR UPDATE OF s`;
  const staff = await tx.user.findFirst({ where: { clinicId, email: demoEmail("RECEPTIONIST", clinicId) } });
  if (!session || !staff) return null;
  const receptionist: Actor = { userId: staff.id, clinicId, role: "RECEPTIONIST", name: staff.name };
  const doctor: Actor = { userId: session.doctorUserId, clinicId, role: "DOCTOR", name: "" };

  const records = await tx.$queryRaw<Waiting[]>`
    SELECT q.id, q.status::text AS status, q.is_present AS "isPresent", q.skip_count AS "skipCount",
           extract(epoch FROM clock_timestamp() - coalesce(q.started_at, q.called_at, q.created_at))::float8 AS seconds,
           coalesce(u.email = ${demoEmail("PATIENT", clinicId)}, false) AS "isVisitor"
    FROM queue_records q JOIN patient_profiles p ON p.id = q.patient_id LEFT JOIN users u ON u.id = p.user_id
    WHERE q.practice_session_id = ${session.id}::uuid AND q.status IN ('WAITING', 'CALLED', 'IN_CONSULTATION')
    ORDER BY q.number`;
  const consulting = records.find((r) => r.status === "IN_CONSULTATION");
  const called = records.find((r) => r.status === "CALLED");
  const waiting = records.filter((r) => r.status === "WAITING");

  if (consulting && consulting.seconds >= CONSULT_SECONDS) {
    return `Selesai ${await finishConsultation(tx, doctor, { recordId: consulting.id })}`;
  }
  if (called && !consulting && called.seconds >= MIN_STEP_SECONDS) {
    return `Mulai ${await startConsultation(tx, doctor, { recordId: called.id })}`;
  }
  if (!called && waiting.some((r) => r.isPresent)) return `Panggil ${await callNext(tx, doctor, { sessionId: session.id })}`;
  // Check-in pengunjung sengaja dibiarkan, supaya ia mencobanya sendiri di loket.
  const arriving = waiting.find((r) => !r.isPresent && r.skipCount === 0 && !r.isVisitor);
  if (arriving) return `Check-in ${await checkIn(tx, receptionist, { recordId: arriving.id })}`;
  if (waiting.length < 4 && session.freeSeats > 0) {
    const pick = Math.floor(Math.random() * WALK_IN_PATIENTS.length);
    const { number } = await registerWalkIn(tx, receptionist, {
      sessionId: session.id, patient: { name: WALK_IN_PATIENTS[pick]!, phone: phone(100 + pick) },
    });
    return `Walk-in ${number}`;
  }
  return null;
}

/** Pembersihan harian. Keamanan demo tidak bergantung pada ini. */
export const deleteExpiredDemos = (db: PrismaClient) =>
  db.$executeRaw`DELETE FROM clinics WHERE demo_expires_at <= clock_timestamp()`;

