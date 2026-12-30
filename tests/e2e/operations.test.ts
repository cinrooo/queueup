import type { Browser, BrowserContextOptions } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { getDb } from "@/server/db";
import { LAPTOP, launchBrowser, PHONE, TV } from "../helpers/browser";
import { startFakeRealtime, type FakeRealtime } from "../helpers/fake-realtime";
import { createPool } from "../helpers/fixtures";
import { createLogin } from "../helpers/login";
import { addSession, book, createScenario, putInto, shiftSession } from "../helpers/scenario";
import { getTestDatabaseUrl } from "../helpers/test-database-url";
import { openPage, shot, signIn, waitLive, waitText } from "../helpers/ui";

const pool = createPool();
let db: PrismaClient;
let browser: Browser;
let realtime: FakeRealtime;
const problems: string[] = [];
const newPage = (options: BrowserContextOptions) => openPage(browser, options, problems);

beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", getTestDatabaseUrl());
  db = getDb();
  realtime = await startFakeRealtime(pool);
  browser = await launchBrowser();
});
afterAll(async () => {
  await browser?.close();
  await realtime.stop();
  await db.$disconnect();
  await pool.end();
  vi.unstubAllEnvs();
});

/** Pasien ke-n mendapat akun yang bisa masuk, supaya bisa dibuka di HP. */
async function clinicInProgress(patients: number) {
  const s = await createScenario(pool, { patients: 0, startsIn: 200, duration: 180 });
  await pool.query("UPDATE users SET name = 'dr. Sari Melati' WHERE id = $1", [s.doctorUserId]);
  const names = ["Bagas Fiktif", "Citra Fiktif", "Damar Fiktif", "Eka Fiktif", "Fajar Fiktif"];
  const people = [];
  for (let i = 0; i < patients; i++) {
    const user = await createLogin(db, s.clinicId, "PATIENT");
    const profile = await db.patientProfile.create({ data: { clinicId: s.clinicId, userId: user.id, name: names[i]!, phone: `08120000000${i}` } });
    people.push({ id: profile.id, userId: user.id, email: user.email, actor: { userId: user.id, clinicId: s.clinicId, role: "PATIENT" as const, name: names[i]! } });
  }
  const scenario = { ...s, patients: people };
  const ids: string[] = [];
  for (let i = 0; i < patients; i++) ids.push(await book(db, scenario, i));
  await shiftSession(pool, s.sessionId, -230); // Sesi sudah berjalan 30 menit.
  return { s: scenario, ids };
}
const staffPage = async (clinicId: string, role: "RECEPTIONIST" | "ADMIN" | "DOCTOR") => {
  const user = await createLogin(db, clinicId, role);
  const page = await newPage(LAPTOP);
  await signIn(page, user.email);
  return page;
};

describe("sinyal langsung antar layar", () => {
  it("dua loket, layar TV, dan HP pasien berubah dalam 3 detik, lalu bertahan saat koneksi putus", async () => {
    const { s } = await clinicInProgress(3);
    const [deskA, deskB] = [await staffPage(s.clinicId, "RECEPTIONIST"), await staffPage(s.clinicId, "RECEPTIONIST")];
    const tv = await newPage(TV);
    await tv.goto(`/layar/${(await db.clinic.findUniqueOrThrow({ where: { id: s.clinicId } })).tvCode}`);
    await tv.getByRole("button", { name: "Aktifkan suara" }).click();
    const phone = await newPage(PHONE);
    await signIn(phone, s.patients[0]!.email);
    for (const page of [deskA, deskB, tv, phone]) await waitLive(page, "live");

    await waitText(deskA, /Terlambat 30 menit/);
    await deskA.getByRole("button", { name: "Check-in A-001" }).click();
    // Loket kedua belum menekan apa pun, tetapi tombolnya sudah hilang.
    await deskB.getByRole("button", { name: "Check-in A-001" }).waitFor({ state: "detached", timeout: 3_000 });
    await deskB.getByRole("button", { name: "Panggil berikutnya" }).click();
    await Promise.all([
      deskA.getByRole("button", { name: "Mulai konsultasi" }).waitFor({ timeout: 3_000 }),
      tv.getByLabel("Panggilan").getByText("Bagas, Ruang 1").waitFor({ timeout: 3_000 }),
      phone.getByText("Silakan ke Ruang 1 sekarang").waitFor({ timeout: 3_000 }),
    ]);
    await shot(deskA, "m3-loket");
    // Yang lewat kabel hanya sinyal: tidak ada nama atau nomor di pesannya.
    const { rows } = await pool.query("SELECT payload::text FROM realtime.messages WHERE topic = $1", [`klinik:${s.clinicId}`]);
    expect(rows.every((row) => /^\{"version": \d+, "sessionId": "[0-9a-f-]{36}"\}$/.test(row.payload))).toBe(true);
    // Layar hanya pernah mendengar, tidak pernah mengirim.
    expect(realtime.received).toEqual([]);

    await realtime.stop();
    for (const page of [deskA, tv, phone]) await waitLive(page, "polling");
    await waitText(deskA, "Diperbarui tiap 15 detik");
    await deskA.getByRole("button", { name: "Mulai konsultasi" }).click();
    await phone.getByText("Sedang konsultasi").waitFor({ timeout: 17_000 });
    await tv.getByText("Bagas, sedang konsultasi").waitFor({ timeout: 17_000 });

    realtime = await startFakeRealtime(pool);
    for (const page of [deskA, deskB, tv, phone]) await page.locator('[data-live="live"]').waitFor({ timeout: 40_000 });
    await deskA.getByRole("button", { name: "Selesai konsultasi" }).click();
    await phone.getByText("Belum ada nomor antrean").waitFor({ timeout: 3_000 });
  }, 150_000);

  it("dua loket yang menekan bersamaan: satu berhasil, satu mendapat penjelasan", async () => {
    const { s, ids } = await clinicInProgress(2);
    for (const id of ids) await putInto(pool, id, "PRESENT");
    const desks = [await staffPage(s.clinicId, "RECEPTIONIST"), await staffPage(s.clinicId, "RECEPTIONIST")];
    const buttons = desks.map((desk) => desk.getByRole("button", { name: "Panggil berikutnya" }));
    for (const button of buttons) await button.waitFor();
    await Promise.all(buttons.map((button) => button.click()));
    for (const desk of desks) await desk.getByRole("button", { name: "Mulai konsultasi" }).waitFor();
    expect(await db.activityLog.count({ where: { clinicId: s.clinicId, action: "queue.call" } })).toBe(1);
    expect(await db.queueRecord.count({ where: { clinicId: s.clinicId, status: "CALLED" } })).toBe(1);
  }, 60_000);
});

describe("mengelola sesi dari loket", () => {
  it("menambah kuota, menutup pendaftaran, meninjau satu per satu, lalu menyelesaikan", async () => {
    const { s, ids } = await clinicInProgress(4);
    await putInto(pool, ids[0]!, "PRESENT");
    await putInto(pool, ids[1]!, "SKIPPED");
    await putInto(pool, ids[3]!, "IN_CONSULTATION");
    const desk = await staffPage(s.clinicId, "RECEPTIONIST");
    await desk.getByRole("button", { name: "Tambah kuota" }).click();
    await desk.getByLabel("Tambahan").fill("3");
    await desk.getByRole("button", { name: "Tambah", exact: true }).click();
    await waitText(desk, "Tulis alasannya, minimal 3 huruf.");
    await desk.getByLabel("Alasan", { exact: true }).fill("Dokter bersedia lembur");
    await desk.getByRole("button", { name: "Tambah", exact: true }).click();
    await waitText(desk, /dari 15 tempat/);
    expect(await desk.getByRole("button", { name: "Batalkan sesi" }).count()).toBe(0);

    await desk.getByRole("button", { name: "Tutup pendaftaran" }).click();
    await desk.getByRole("button", { name: "Ya, tutup pendaftaran" }).click();
    await waitText(desk, "Pendaftaran ditutup");
    await waitText(desk, "Tidak ada sesi yang masih menerima pasien hari ini.");
    await desk.getByRole("link", { name: "Tinjau dan selesaikan sesi" }).click();
    await waitText(desk, "Hadir, tetapi tidak sempat dilayani.");
    expect(await desk.getByRole("button", { name: "Selesaikan sesi" }).isDisabled()).toBe(true);
    await shot(desk, "m3-tinjau");
    await desk.getByRole("button", { name: "Batalkan oleh klinik A-001" }).click();
    await desk.getByRole("button", { name: "Tidak hadir A-002" }).click();
    await desk.getByRole("button", { name: "Tidak hadir A-003" }).click();
    await desk.getByRole("button", { name: "Selesai konsultasi" }).click();
    await waitText(desk, "Selesai 1, dibatalkan 1, tidak hadir 2.");
    await desk.getByRole("button", { name: "Selesaikan sesi" }).click();
    await waitText(desk, "Sesi ini sudah selesai.");
    expect((await db.practiceSession.findUniqueOrThrow({ where: { id: s.sessionId } })).status).toBe("COMPLETED");
  }, 90_000);

  it("sesi kemarin yang terlupakan muncul di Perlu ditinjau, dan yang tidak hadir bisa diberi nomor baru", async () => {
    const { s, ids } = await clinicInProgress(1);
    await putInto(pool, ids[0]!, "NO_SHOW");
    const old = await addSession(pool, s, { startsIn: 600 });
    await book(db, s, 0, old);
    await shiftSession(pool, old, -2 * 24 * 60);
    await pool.query("UPDATE practice_sessions SET status = 'REGISTRATION_CLOSED' WHERE id = $1", [old]);
    const desk = await staffPage(s.clinicId, "RECEPTIONIST");
    await waitText(desk, "1 nomor belum diputuskan.");
    await desk.getByText(/tidak hadir 1/).click();
    await desk.getByRole("button", { name: "Beri nomor baru untuk Bagas Fiktif" }).click();
    await desk.getByLabel("Hadir").getByText("A-002").waitFor();
    await shot(desk, "m3-perlu-ditinjau");
    await desk.getByRole("link", { name: /^Tinjau sesi/ }).click();
    await desk.getByRole("button", { name: "Tidak hadir A-001" }).click();
    await desk.getByRole("button", { name: "Selesaikan sesi" }).click();
    await waitText(desk, "Sesi ini sudah selesai.");
  }, 60_000);
});

describe("jadwal, dokter, dan admin", () => {
  it("dokter mengajukan libur, admin menyetujui, dan pasien mendapat kabar beserta alasannya", async () => {
    const { s } = await clinicInProgress(1);
    const tomorrow = await addSession(pool, s, { startsIn: 26 * 60 });
    await book(db, s, 0, tomorrow);
    await pool.query("UPDATE users SET email = $2 WHERE id = $1", [s.doctorUserId, `dokter-${s.clinicId}@contoh.test`]);
    const { hashPassword } = await import("better-auth/crypto");
    const { PASSWORD } = await import("../helpers/login");
    await db.authAccount.create({ data: { userId: s.doctorUserId, accountId: s.doctorUserId, providerId: "credential", password: await hashPassword(PASSWORD) } });
    const doctor = await newPage(PHONE);
    await signIn(doctor, `dokter-${s.clinicId}@contoh.test`);
    await doctor.getByRole("button", { name: "Ajukan libur" }).click();
    await doctor.getByLabel("Alasan").fill("Seminar di luar kota");
    await doctor.getByRole("button", { name: "Kirim pengajuan" }).click();
    await waitText(doctor, "menunggu keputusan admin: Seminar di luar kota");
    await shot(doctor, "m3-dokter-hp");
    expect(await doctor.getByRole("button", { name: /Tambah kuota|Tutup pendaftaran|Batalkan/ }).count()).toBe(0);

    const admin = await staffPage(s.clinicId, "ADMIN");
    await waitText(admin, "Alasan: Seminar di luar kota");
    await shot(admin, "m3-admin");
    await admin.getByRole("button", { name: "Setujui dan batalkan sesi" }).click();
    await waitText(admin, "1 nomor di sesi ini ikut batal");
    await admin.getByRole("button", { name: "Batalkan sesi ini" }).click();
    await admin.getByRole("heading", { name: "Pengajuan libur" }).waitFor({ state: "detached" });

    const phone = await newPage(PHONE);
    await signIn(phone, s.patients[0]!.email);
    await waitText(phone, /dibatalkan\. Alasan: Seminar di luar kota/);
    await admin.goto("/jadwal");
    await waitText(admin, "Dibatalkan");
    await shot(admin, "m3-jadwal");
    const small = await staffPage(s.clinicId, "RECEPTIONIST");
    await small.setViewportSize({ width: 375, height: 800 });
    await waitText(small, "Antrean hari ini");
    await shot(small, "m3-loket-hp");
    await small.goto("/jadwal");
    await waitText(small, "Jadwal dan kapasitas");
    await shot(small, "m3-jadwal-hp");
  }, 90_000);

  it("tidak ada kesalahan JavaScript di halaman mana pun", () => {
    expect(problems).toEqual([]);
  });
});
