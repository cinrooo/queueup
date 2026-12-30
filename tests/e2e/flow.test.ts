import type { Browser, BrowserContextOptions } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { getDb } from "@/server/db";
import { LAPTOP, launchBrowser, PHONE, TV } from "../helpers/browser";
import { createPool } from "../helpers/fixtures";
import { createLogin, PASSWORD } from "../helpers/login";
import { ageCall, createScenario, shiftSession, type Scenario } from "../helpers/scenario";
import { SERVER_URL } from "../helpers/start-server";
import { getTestDatabaseUrl } from "../helpers/test-database-url";
import { openPage, shot, signIn, waitText } from "../helpers/ui";

// Berkas ini sengaja berjalan tanpa server real-time, jadi sekaligus membuktikan semua layar
// tetap bekerja dengan pengecekan berkala.

const pool = createPool();
let db: PrismaClient;
let browser: Browser;
let clinic: Scenario;
const problems: string[] = [];

beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", getTestDatabaseUrl());
  db = getDb();
  browser = await launchBrowser();
  // Klinik tertua adalah klinik utama, tempat pendaftaran publik masuk.
  clinic = await createScenario(pool, { patients: 0, startsIn: 200, duration: 120, clinic: { created_at: new Date("2000-01-01") } });
  await pool.query("UPDATE users SET name = 'dr. Sari Melati' WHERE id = $1", [clinic.doctorUserId]);
});
afterAll(async () => {
  await browser?.close();
  await db.$disconnect();
  await pool.end();
  vi.unstubAllEnvs();
});

const newPage = (options: BrowserContextOptions) => openPage(browser, options, problems);

describe("dari reservasi sampai selesai, di tiga layar", () => {
  it("pasien memesan di HP, dipanggil dari loket, dan terlihat di TV", async () => {
    const phone = await newPage(PHONE);
    await phone.goto("/daftar");
    await shot(phone, "daftar-hp");
    await phone.getByRole("button", { name: "Daftar" }).click();
    await waitText(phone, "Tulis nama minimal 2 huruf.");
    await phone.getByLabel("Nama").fill("Wulan Fiktif Sari");
    await phone.getByLabel("Nomor telepon").fill("0812 3456 7890");
    await phone.getByLabel("Email").fill("wulan@contoh.test");
    await phone.getByLabel("Kata sandi").fill(PASSWORD);
    await phone.getByRole("button", { name: "Daftar" }).click();
    await waitText(phone, "Belum ada nomor antrean");
    await shot(phone, "dashboard-kosong-hp");

    await phone.getByRole("link", { name: "Buat reservasi" }).first().click();
    await phone.getByRole("link", { name: /Pilih dr\. Sari Melati/ }).waitFor();
    await shot(phone, "pilih-sesi-hp");
    await phone.getByRole("link", { name: /Pilih dr\. Sari Melati/ }).click();
    await waitText(phone, /Anda bisa membatalkan sendiri sampai/);
    await shot(phone, "konfirmasi-hp");
    await phone.getByRole("button", { name: "Ambil nomor" }).dblclick();
    await phone.getByLabel("Nomor A-001").waitFor();
    await phone.getByRole("button", { name: "Aktifkan suara panggilan" }).click();
    await waitText(phone, /Suara panggilan aktif/);
    await shot(phone, "karcis-hp");
    expect(await db.queueRecord.count({ where: { practiceSessionId: clinic.sessionId } })).toBe(1);

    // Waktunya digeser ke jam praktik, lalu loket dan TV dibuka.
    await shiftSession(pool, clinic.sessionId, -210);
    const staff = await createLogin(db, clinic.clinicId, "RECEPTIONIST");
    const desk = await newPage(LAPTOP);
    await signIn(desk, staff.email);
    await desk.getByRole("button", { name: "Check-in A-001" }).waitFor();
    expect(await desk.getByRole("button", { name: "Panggil berikutnya" }).isDisabled()).toBe(true);
    const code = (await db.clinic.findUniqueOrThrow({ where: { id: clinic.clinicId } })).tvCode;
    const tv = await newPage(TV);
    await tv.goto(`/layar/${code}`);
    await waitText(tv, "Belum ada panggilan");
    await tv.getByRole("button", { name: "Aktifkan suara" }).click();

    await desk.getByRole("button", { name: "Check-in A-001" }).click();
    await desk.getByRole("button", { name: "Panggil berikutnya" }).click();
    await desk.getByRole("button", { name: "Mulai konsultasi" }).waitFor();
    await waitText(desk, /bisa dipakai dalam/);
    await shot(desk, "loket-dipanggil");

    await Promise.all([
      tv.getByLabel("Panggilan").getByText("Wulan, Ruang 1").waitFor(),
      phone.getByText("Silakan ke Ruang 1 sekarang").waitFor(),
    ]);
    await shot(tv, "tv-panggilan");
    await shot(phone, "karcis-dipanggil-hp");
    expect(await tv.content()).not.toMatch(/Fiktif Sari|0812/);
    await tv.getByLabel("Panggilan").waitFor({ state: "detached" });
    await shot(tv, "tv");

    await desk.getByRole("button", { name: "Mulai konsultasi" }).click();
    await desk.getByRole("button", { name: "Selesai konsultasi" }).click();
    await waitText(desk, "Tidak ada nomor yang menunggu.");
    await phone.goto("/riwayat");
    await waitText(phone, "Selesai");
    await shot(phone, "riwayat-hp");
  }, 120_000);

  it("resepsionis mendaftarkan walk-in, termasuk pasien yang diblokir online", async () => {
    await pool.query(
      `INSERT INTO patient_profiles (clinic_id, name, phone, online_blocked_until) VALUES ($1, 'Yoga Diblokir', '081300001111', now() + interval '5 days')`,
      [clinic.clinicId]);
    const staff = await createLogin(db, clinic.clinicId, "RECEPTIONIST");
    const desk = await newPage(LAPTOP);
    await signIn(desk, staff.email);
    await desk.getByLabel("Cari pasien lama").fill("yoga");
    await waitText(desk, /Tetap bisa didaftarkan di sini/);
    await shot(desk, "loket-walk-in");
    await desk.getByRole("button", { name: "Daftarkan Yoga Diblokir" }).click();
    await waitText(desk, /Pasien tercatat hadir/);

    await desk.getByLabel("Nama", { exact: true }).fill("Zahra Baru");
    await desk.getByLabel("Nomor telepon", { exact: true }).fill("12");
    await desk.getByRole("button", { name: "Daftarkan pasien baru" }).click();
    await waitText(desk, /Tulis nomor telepon Indonesia/);
    await desk.getByLabel("Nomor telepon", { exact: true }).fill("0813 9999 0000");
    await desk.getByRole("button", { name: "Daftarkan pasien baru" }).click();
    await waitText(desk, "Zahra Baru");

    // Panggil, tunggu 2 menit, lewati, lalu datang kembali.
    await desk.getByRole("button", { name: "Panggil berikutnya" }).click();
    const skipButton = desk.getByRole("button", { name: "Lewati" });
    await skipButton.waitFor();
    expect(await skipButton.isDisabled()).toBe(true);
    const called = await db.queueRecord.findFirstOrThrow({ where: { practiceSessionId: clinic.sessionId, status: "CALLED" } });
    await ageCall(pool, called.id);
    await desk.reload();
    await desk.getByRole("button", { name: "Lewati" }).click();
    await desk.getByRole("button", { name: /Datang kembali/ }).click();
    await desk.getByRole("button", { name: /Datang kembali/ }).waitFor({ state: "detached" });

    await desk.getByRole("button", { name: "Batalkan A-003" }).click();
    await desk.getByRole("button", { name: "Batalkan nomor" }).click();
    await waitText(desk, "Tulis alasan pembatalan.");
    await desk.getByLabel("Alasan pembatalan A-003").fill("Pasien pulang");
    await desk.getByRole("button", { name: "Batalkan nomor" }).click();
    await waitText(desk, /dibatalkan 1/);
    await shot(desk, "loket-akhir");
  }, 120_000);

  it("pasien membatalkan sendiri, dan yang diblokir tidak ditawari reservasi", async () => {
    const phone = await newPage(PHONE);
    await phone.goto("/daftar");
    await phone.getByLabel("Nama").fill("Tari Fiktif");
    await phone.getByLabel("Nomor telepon").fill("081277776666");
    await phone.getByLabel("Email").fill("tari@contoh.test");
    await phone.getByLabel("Kata sandi").fill(PASSWORD);
    await phone.getByRole("button", { name: "Daftar" }).click();
    await waitText(phone, "Belum ada nomor antrean");
    // Sesi besok, supaya masih di luar batas 2 jam.
    const { addSession } = await import("../helpers/scenario");
    const tomorrow = await addSession(pool, clinic, { startsIn: 26 * 60 });
    await phone.goto(`/reservasi/${tomorrow}`);
    await phone.getByRole("button", { name: "Ambil nomor" }).click();
    await phone.getByRole("button", { name: "Batalkan reservasi" }).click();
    await shot(phone, "batalkan-hp");
    await phone.getByRole("button", { name: "Ya, batalkan" }).click();
    await waitText(phone, "Belum ada nomor antrean");

    await pool.query("UPDATE patient_profiles SET online_blocked_until = now() + interval '14 days' WHERE phone = '081277776666'");
    await phone.goto("/dashboard");
    await waitText(phone, /tetap bisa mendaftar langsung di loket/);
    await shot(phone, "diblokir-hp");
    await phone.goto(`/reservasi/${tomorrow}`);
    await waitText(phone, /Reservasi online ditutup sampai/);
    expect(await phone.getByRole("button", { name: "Ambil nomor" }).count()).toBe(0);
  }, 120_000);
});

describe("permintaan yang dipalsukan", () => {
  it("tindakan loket yang diputar ulang dengan cookie pasien ditolak server", async () => {
    const staff = await createLogin(db, clinic.clinicId, "RECEPTIONIST");
    const desk = await newPage(LAPTOP);
    await signIn(desk, staff.email);
    await desk.getByRole("button", { name: "Panggil berikutnya" }).waitFor();
    // Permintaan aslinya ditahan, lalu dikirim oleh orang lain.
    const captured = new Promise<{ id: string; body: string }>((resolve) => {
      void desk.route("**/loket", (route) => {
        const request = route.request();
        const id = request.headers()["next-action"];
        if (request.method() !== "POST" || !id) return route.continue();
        resolve({ id, body: request.postData() ?? "" });
        return route.abort();
      });
    });
    await desk.getByRole("button", { name: "Panggil berikutnya" }).click();
    const { id, body } = await captured;

    const patient = await newPage(PHONE);
    await signIn(patient, "wulan@contoh.test");
    await waitText(patient, "Nomor saya");
    const cookie = (await patient.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
    const before = await db.activityLog.count();
    const send = (headers: Record<string, string>) =>
      fetch(`${SERVER_URL}/dashboard`, {
        method: "POST", body, redirect: "manual",
        headers: { "Next-Action": id, "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: SERVER_URL, ...headers },
      });
    expect(await (await send({ cookie })).text()).toContain("tidak punya izin");
    // Tanpa login, dan dari situs lain dengan cookie yang sah.
    expect(await (await send({ cookie: "queueup.session_token=palsu.palsu" })).text()).not.toContain('"ok":true');
    expect((await send({ cookie, Origin: "https://situs-lain.example" })).status).toBe(500);
    expect(await db.activityLog.count()).toBe(before);
  }, 60_000);
});

describe("demo lewat tombolnya", () => {
  it("membuat klinik, berganti empat peran, dan antreannya bergerak sendiri", async () => {
    const page = await newPage(LAPTOP);
    await page.goto("/");
    await shot(page, "beranda");
    await page.getByRole("button", { name: "Coba demo" }).click();
    await page.getByLabel("Nomor A-007").waitFor();
    await shot(page, "demo-pasien");
    await page.getByRole("button", { name: "Resepsionis" }).click();
    await page.getByRole("heading", { name: "Antrean hari ini" }).waitFor();
    await shot(page, "demo-loket");
    const user = await db.user.findFirstOrThrow({ where: { name: "Tamu Demo" }, orderBy: { createdAt: "desc" } });
    const logs = () => db.activityLog.count({ where: { clinicId: user.clinicId } });
    const before = await logs();
    await expect.poll(logs, { timeout: 25_000 }).toBeGreaterThan(before);
    await page.getByRole("button", { name: "Dokter", exact: true }).click();
    await page.getByRole("heading", { name: "Sesi saya hari ini" }).waitFor();
    expect(await page.getByRole("button", { name: /Check-in/ }).count()).toBe(0);
    await page.getByRole("button", { name: "Admin", exact: true }).click();
    await page.getByRole("heading", { name: "Pantauan hari ini" }).waitFor();
    const phone = await newPage(PHONE);
    await phone.goto("/");
    await shot(phone, "beranda-hp");
  }, 90_000);

  it("tidak ada kesalahan JavaScript di halaman mana pun", () => {
    expect(problems).toEqual([]);
  });
});
