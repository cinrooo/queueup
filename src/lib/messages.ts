import { formatDay } from "./format";
import type { RuleCode } from "@/server/services/errors";

const RULE_MESSAGES: Record<RuleCode, string> = {
  NOT_FOUND: "Data tidak ditemukan. Muat ulang halaman ini.",
  STATUS_CHANGED: "Status nomor ini sudah berubah. Lihat keadaan terbarunya, lalu coba lagi.",
  SESSION_NOT_OPEN: "Sesi ini sudah tidak menerima pasien. Pilih sesi lain.",
  SESSION_NOT_ACTIVE: "Tindakan ini tidak berlaku untuk keadaan sesi sekarang. Muat ulang halaman.",
  SESSION_FULL: "Sesi ini sudah penuh. Pilih sesi lain.",
  BOOKING_CLOSED: "Reservasi online ditutup 1 jam sebelum sesi. Datang langsung ke loket untuk mendaftar.",
  TOO_FAR: "Reservasi hanya bisa untuk 7 hari ke depan.",
  PATIENT_BLOCKED: "Reservasi online sedang ditutup untuk akun ini. Daftar langsung di loket klinik.",
  CANCEL_TOO_LATE: "Pembatalan sendiri ditutup 2 jam sebelum sesi. Hubungi resepsionis untuk membatalkan.",
  ALREADY_QUEUED: "Pasien ini sudah punya nomor di sesi yang sama.",
  NOT_SESSION_DAY: "Check-in baru bisa dilakukan pada hari sesinya.",
  ALREADY_PRESENT: "Pasien ini sudah tercatat hadir.",
  SOMEONE_CALLED: "Masih ada nomor yang sedang dipanggil. Selesaikan dulu nomor itu.",
  SOMEONE_IN_CONSULTATION: "Masih ada pasien di ruang dokter. Tunggu sampai konsultasinya selesai.",
  EARLIER_SESSION_BUSY: "Dokter ini masih melayani pasien di sesinya yang lain.",
  NO_ONE_WAITING: "Belum ada pasien hadir yang menunggu.",
  TOO_EARLY: "Tunggu 2 menit sejak panggilan pertama.",
  ALREADY_RECALLED: "Nomor ini sudah dipanggil ulang.",
  ALREADY_SKIPPED: "Nomor ini sudah pernah dilewati. Pilih panggil ulang atau tidak hadir.",
  RECALL_FIRST: "Panggil ulang dulu sebelum menandai tidak hadir.",
  STILL_ACTIVE: "Masih ada nomor yang belum selesai di sesi ini.",
  SESSION_STARTED: "Sesi ini sudah dimulai. Hubungi admin untuk membatalkannya.",
  LEAVE_PENDING: "Pengajuan libur untuk sesi ini sudah dikirim dan menunggu keputusan admin.",
  QUOTA_TOO_LOW: "Kuota tidak bisa lebih kecil dari jumlah tempat yang sudah terpakai.",
  NAME_TAKEN: "Nama itu sudah dipakai.",
  IN_USE: "Masih dipakai oleh dokter, jadwal, atau sesi, jadi belum bisa dihapus.",
  LETTER_TAKEN: "Huruf antrean itu sudah dipakai dokter lain.",
  LETTER_IN_USE: "Huruf antrean tidak bisa diganti, karena dokter ini sudah pernah menerbitkan nomor.",
  SCHEDULE_CONFLICT: "Jam itu bentrok dengan jadwal lain untuk dokter atau ruangan yang sama.",
  SLOT_TAKEN: "Dokter ini sudah punya jadwal di hari dan sesi yang sama.",
  DOCTOR_BUSY: "Dokter ini masih punya nomor aktif atau sesi yang sedang berjalan. Selesaikan atau batalkan dulu.",
  PATIENT_HAS_NUMBERS: "Pasien ini masih punya nomor aktif. Batalkan reservasinya dulu.",
  LAST_ADMIN: "Ini admin aktif terakhir. Jadikan orang lain admin lebih dulu.",
  WRONG_ACCOUNT_TYPE: "Tindakan ini tidak berlaku untuk jenis akun tersebut.",
  DEMO_LOCKED: "Pengelolaan akun dimatikan di demo.",
  EMAIL_TAKEN: "Email ini sudah terdaftar. Silakan masuk.",
  NO_CLINIC: "Pendaftaran belum dibuka. Untuk melihat aplikasinya, mulai demo dari halaman depan.",
  RATE_LIMITED: "Terlalu banyak percobaan. Coba lagi sebentar lagi.",
  DEMO_FULL: "Semua tempat demo sedang dipakai. Coba lagi sekitar 15 menit lagi.",
};

export function ruleMessage(code: string, details: { until?: Date; number?: string; minimum?: number } = {}): string {
  if (code === "PATIENT_BLOCKED" && details.until) {
    return `Reservasi online ditutup sampai ${formatDay(details.until)}. Daftar langsung di loket klinik.`;
  }
  if (code === "QUOTA_TOO_LOW" && details.minimum) return `Kuota minimal ${details.minimum}, sesuai jumlah tempat yang sudah terpakai.`;
  if (code === "ALREADY_QUEUED" && details.number) return `Pasien ini sudah memegang nomor ${details.number} di sesi yang sama.`;
  return Object.hasOwn(RULE_MESSAGES, code)
    ? RULE_MESSAGES[code as RuleCode]
    : "Belum berhasil. Muat ulang halaman, lalu coba lagi.";
}
