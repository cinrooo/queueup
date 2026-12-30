import type { UserRole } from "@/generated/prisma/enums";

/**
 * Satu-satunya sumber izin, mengikuti tabel di bagian 5 dokumen rancangan.
 * Tindakan atau peran yang tidak tercantum otomatis ditolak.
 *
 * Yang diputuskan di sini hanya SIAPA dan DATA SIAPA. Aturan waktu, kuota, blokir,
 * dan kewajiban alasan adalah aturan bisnis, dan diperiksa oleh layanannya.
 */
export type Scope =
  /** Semua data di kliniknya sendiri. */
  | "clinic"
  /** Sama, tetapi hanya nama, telepon, reservasi, dan status blokir. */
  | "clinic_limited"
  /** Hanya data miliknya sendiri. */
  | "own"
  /** Hanya sesi, jadwal, atau pasien dari dokter itu sendiri. */
  | "own_doctor";

type Rule = Partial<Record<UserRole, Scope>>;

const STAFF: Rule = { RECEPTIONIST: "clinic", ADMIN: "clinic" };
const STAFF_AND_DOCTOR: Rule = { DOCTOR: "own_doctor", ...STAFF };
const ADMIN_ONLY: Rule = { ADMIN: "clinic" };

export const PERMISSIONS = {
  /** Lihat dokter dan jadwal. */
  "doctor.view": { PATIENT: "clinic", DOCTOR: "clinic", RECEPTIONIST: "clinic", ADMIN: "clinic" },
  "appointment.create_online": { PATIENT: "own" },
  "appointment.create_walk_in": STAFF,
  "appointment.cancel": { PATIENT: "own", ...STAFF },
  /** Check-in dan catat pasien datang kembali. */
  "queue.check_in": STAFF,
  /** Panggil berikutnya, panggil ulang, lewati. */
  "queue.call": STAFF_AND_DOCTOR,
  /** Mulai dan selesaikan konsultasi. */
  "queue.consult": STAFF_AND_DOCTOR,
  "queue.mark_no_show": STAFF,
  /** Tutup pendaftaran, tinjau, dan selesaikan sesi. */
  "session.close": STAFF,
  "session.add_quota": STAFF,
  "session.cancel": ADMIN_ONLY,
  "strike.void": ADMIN_ONLY,
  "patient.view": { PATIENT: "own", DOCTOR: "own_doctor", RECEPTIONIST: "clinic_limited", ADMIN: "clinic" },
  "schedule.manage": ADMIN_ONLY,
  /** Dokter mengajukan libur untuk jadwalnya sendiri. */
  "schedule.request_leave": { DOCTOR: "own_doctor" },
  /** Kelola dokter, layanan, staf, dan jam. */
  "clinic.manage": ADMIN_ONLY,
  "report.view": { DOCTOR: "own_doctor", ADMIN: "clinic" },
  "activity_log.view": ADMIN_ONLY,
} as const satisfies Record<string, Rule>;

export type Action = keyof typeof PERMISSIONS;
