import type { Browser, BrowserContextOptions } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient, UserRole } from "@/generated/prisma/client";
import { getDb } from "@/server/db";
import { addPastSessions } from "@/server/services/demo-history";
import { checkAccessibility } from "../helpers/axe";
import { LAPTOP, launchBrowser, PHONE, TV } from "../helpers/browser";
import { createPool, insert } from "../helpers/fixtures";
import { createLogin, PASSWORD } from "../helpers/login";
import { book, createScenario, putInto, shiftSession, type Scenario } from "../helpers/scenario";
import { getTestDatabaseUrl } from "../helpers/test-database-url";
import { openPage, shot, signIn, waitText } from "../helpers/ui";

const pool = createPool();
let db: PrismaClient;
let browser: Browser;
const problems: string[] = [];
const newPage = (options: BrowserContextOptions) => openPage(browser, options, problems);

beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", getTestDatabaseUrl());
  db = getDb();
  browser = await launchBrowser();
});
afterAll(async () => {
  await browser?.close();
  await db.$disconnect();
  await pool.end();
  vi.unstubAllEnvs();
});

/** Klinik dengan dua dokter berfoto dan riwayat 90 hari. */
async function busyClinic(): Promise<Scenario> {
  const s = await createScenario(pool, { patients: 1, startsIn: 200 });
  await pool.query("UPDATE users SET name = 'dr. Sari Melati', image = '/foto/dokter-wanita.webp' WHERE id = $1", [s.doctorUserId]);
  const userId = await insert(pool, "users", { clinic_id: s.clinicId, name: "drg. Bimo Aditya", email: `${crypto.randomUUID()}@contoh.test`, role: "DOCTOR", image: "/foto/dokter-pria.webp" });
  const dental = await insert(pool, "specializations", { clinic_id: s.clinicId, name: "Dokter gigi" });
  const roomId = await insert(pool, "rooms", { clinic_id: s.clinicId, name: "Ruang 2" });
  const doctorId = await insert(pool, "doctors", { clinic_id: s.clinicId, user_id: userId, specialization_id: dental, queue_letter: "B" });
  const pattern = { clinic_id: s.clinicId, day_of_week: 1 };
  await insert(pool, "doctor_schedules", { ...pattern, doctor_id: s.doctorId, room_id: s.roomId, slot: "MORNING", start_minute: 480, end_minute: 660, quota: 12 });
  await insert(pool, "doctor_schedules", { ...pattern, doctor_id: doctorId, room_id: roomId, slot: "AFTERNOON", start_minute: 780, end_minute: 960, quota: 8 });
  await db.$transaction((tx) => addPastSessions(tx, { clinicId: s.clinicId, days: 90, patients: 60 }), { timeout: 30_000 });
  return s;
}
const enter = async (s: Scenario, role: UserRole, options = LAPTOP) => {
  const user = await createLogin(db, s.clinicId, role);
  const page = await newPage(options);
  await signIn(page, user.email);
  await page.getByRole("button", { name: "Keluar" }).waitFor();
  return { page, user };
};

describe("laporan", () => {
  it("menampilkan angka yang sama dengan database, dan filternya bekerja", async () => {
    const s = await busyClinic();
    const { page } = await enter(s, "ADMIN");
    await waitText(page, "7 hari terakhir");
    await shot(page, "m4-pantauan");
    await page.getByRole("link", { name: "Buka laporan lengkap" }).click();
    await waitText(page, "Laporan operasional");
    const figure = (name: string) => page.locator("dl > div", { hasText: name }).locator("dd").first().textContent();
    const count = async (extra: string) => String((await pool.query(
      `SELECT count(*)::int AS n FROM queue_records q JOIN practice_sessions s ON s.id = q.practice_session_id
       WHERE q.clinic_id = $1 AND s.session_date > (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date - 30
         AND s.session_date <= (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date ${extra}`, [s.clinicId])).rows[0].n);
    expect(await figure("Nomor terbit")).toBe(await count(""));
    expect(await figure("Selesai dilayani")).toBe(await count("AND q.status = 'COMPLETED'"));
    await shot(page, "m4-laporan");

    await page.getByRole("combobox", { name: "Dokter" }).selectOption({ label: "drg. Bimo Aditya" });
    await page.getByRole("combobox", { name: "Sesi" }).selectOption("AFTERNOON");
    await page.getByRole("button", { name: "Tampilkan" }).click();
    await page.waitForURL(/dokter=.*sesi=AFTERNOON/);
    expect(await figure("Nomor terbit")).toBe(await count("AND s.slot = 'AFTERNOON'"));

    // Bar grafik memberi rincian saat disentuh penunjuk.
    await page.locator("figure .group").nth(3).hover();
    await page.locator("figure .group:hover p", { hasText: "Selesai dilayani" }).waitFor();

    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Unduh CSV" }).click()]);
    expect(download.suggestedFilename()).toMatch(/^laporan-queueup-.*\.csv$/);

    const today = await page.getByLabel("Sampai tanggal").inputValue();
    await page.goto(`/admin/laporan?dari=${today}&sampai=2020-01-01`);
    await waitText(page, "Tanggal awal harus sebelum tanggal akhir.");
  });

  it("terbaca di HP, dan dokter hanya melihat sesinya sendiri", async () => {
    const s = await busyClinic();
    const { page: phone } = await enter(s, "ADMIN", PHONE);
    await shot(phone, "m4-pantauan-hp");
    for (const name of ["laporan", "dokter", "jadwal-mingguan", "klinik", "akun", "ketidakhadiran", "log"]) {
      await phone.goto(`/admin/${name}`);
      await phone.locator("h1").waitFor();
      await shot(phone, `m4-${name}-hp`);
      await checkAccessibility(phone, `${name} di HP`);
    }
    const email = `${crypto.randomUUID()}@contoh.test`;
    await pool.query("UPDATE users SET email = $2 WHERE id = $1", [s.doctorUserId, email]);
    await db.authAccount.create({
      data: { userId: s.doctorUserId, accountId: s.doctorUserId, providerId: "credential", password: (await db.authAccount.findFirstOrThrow({ where: { user: { clinicId: s.clinicId } } })).password },
    });
    const doctor = await newPage(PHONE);
    await signIn(doctor, email);
    await doctor.getByRole("link", { name: "Ringkasan" }).click();
    await waitText(doctor, "Ringkasan sesi saya");
    expect(await doctor.content()).not.toContain("Bimo Aditya");
    await shot(doctor, "m4-ringkasan-dokter-hp");
  });
});

describe("pengelolaan klinik lewat layar", () => {
  it("admin menambah dokter berfoto dan jadwalnya, lalu pasien melihatnya", async () => {
    const s = await createScenario(pool, { patients: 0, startsIn: 200 });
    const { page } = await enter(s, "ADMIN");
    await page.getByRole("link", { name: "Kelola", exact: true }).click();
    await page.getByRole("button", { name: "Tambah dokter" }).click();
    const form = page.getByRole("form");
    await form.getByLabel("Nama dan gelar").fill("drg. Bimo Aditya");
    await form.getByLabel("Spesialisasi").selectOption({ label: "Umum" });
    await form.getByLabel("Huruf antrean").fill("a");
    await form.getByLabel("Foto dokter pria").check();
    await form.getByLabel("Email untuk masuk").fill(`${crypto.randomUUID()}@contoh.test`);
    await form.getByLabel("Kata sandi awal").fill(PASSWORD);
    await shot(page, "m4-tambah-dokter");
    await page.getByRole("button", { name: "Simpan dokter" }).click();
    await waitText(page, "Huruf antrean itu sudah dipakai dokter lain.");
    // Isian tidak hilang setelah ditolak.
    expect(await form.getByLabel("Nama dan gelar").inputValue()).toBe("drg. Bimo Aditya");
    await form.getByLabel("Huruf antrean").fill("b");
    await page.getByRole("button", { name: "Simpan dokter" }).click();
    await waitText(page, /Dokter ditambahkan/);

    await page.getByRole("link", { name: "Jadwal mingguan" }).click();
    await page.getByRole("button", { name: "Tambah jadwal" }).click();
    await form.getByLabel("Dokter").selectOption({ label: "drg. Bimo Aditya" });
    const { rows: [soon] } = await pool.query("SELECT extract(isodow FROM (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date + 2)::text AS day");
    await form.getByLabel("Hari").selectOption(soon.day);
    await form.getByLabel("Ruangan").selectOption({ label: "Ruang 1" });
    await page.getByRole("button", { name: "Simpan jadwal" }).click();
    await waitText(page, /Jadwal ditambahkan/);
    await shot(page, "m4-jadwal-mingguan");

    await page.getByRole("link", { name: "Data klinik" }).click();
    await page.getByLabel("Senin", { exact: true }).check();
    await page.getByRole("button", { name: "Simpan jam buka" }).click();
    await waitText(page, "Jam buka tersimpan.");
    await page.getByRole("button", { name: "Tambah layanan" }).click();
    await form.getByLabel("Nama layanan").fill("Pemeriksaan gigi");
    await form.getByRole("button", { name: "Simpan" }).click();
    await waitText(page, "Ditambahkan.");
    await shot(page, "m4-data-klinik");

    const account = await createLogin(db, s.clinicId, "PATIENT");
    await db.patientProfile.create({ data: { clinicId: s.clinicId, userId: account.id, name: "Wulan Fiktif", phone: "080000000003" } });
    const phone = await newPage(PHONE);
    await signIn(phone, account.email);
    await phone.getByRole("button", { name: "Keluar" }).waitFor();
    await phone.goto("/reservasi");
    await waitText(phone, "Pemeriksaan gigi");
    await waitText(phone, "08.00 sampai 17.00 WIB");
    const photo = phone.getByRole("region", { name: "drg. Bimo Aditya" }).locator("img");
    expect(await photo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    await shot(phone, "m4-reservasi-foto-hp");
    await checkAccessibility(phone, "reservasi");
    await phone.getByRole("link", { name: /Pilih drg\. Bimo Aditya/ }).first().click();
    await phone.getByRole("button", { name: "Ambil nomor" }).click();
    await waitText(phone, "B-001");
    await shot(phone, "m4-karcis-foto-hp");
    await checkAccessibility(phone, "karcis");
  });

  it("admin mengoreksi ketidakhadiran, mengatur kuota, dan semuanya tercatat", async () => {
    const s = await createScenario(pool, { patients: 2, startsIn: 200 });
    const recordId = await book(db, s);
    await book(db, s, 1);
    await putInto(pool, recordId, "NO_SHOW");
    const { page } = await enter(s, "ADMIN");
    await page.goto("/admin/ketidakhadiran");
    await page.getByRole("button", { name: /Koreksi Pasien Fiktif/ }).click();
    await page.getByLabel("Alasan").fill("Pasien ternyata hadir");
    await page.getByRole("button", { name: "Batalkan catatan ini" }).click();
    await waitText(page, /Dikoreksi .*: Pasien ternyata hadir/);

    await page.goto("/jadwal");
    await page.getByRole("button", { name: "Atur kuota" }).first().click();
    await page.getByLabel("Kuota baru").fill("3");
    await page.getByLabel("Alasan").fill("Dokter pulang cepat");
    await page.getByRole("button", { name: "Simpan kuota" }).click();
    await waitText(page, /1 dari 3/);

    await page.goto("/admin/log");
    await waitText(page, "Ketidakhadiran dikoreksi");
    await waitText(page, "Alasan: Dokter pulang cepat");
    await shot(page, "m4-log");
  });
});

describe("aksesibilitas otomatis, WCAG 2.2 AA", () => {
  it("halaman publik, loket, dokter, dan layar TV", async () => {
    const s = await createScenario(pool, { patients: 2, startsIn: 200 });
    const [called, waiting] = [await book(db, s), await book(db, s, 1)];
    await shiftSession(pool, s.sessionId, -210); // Papan loket sedang ramai saat diperiksa.
    await putInto(pool, called, "RECALLED");
    await putInto(pool, waiting, "PRESENT");
    const guest = await newPage(PHONE);
    for (const path of ["/", "/masuk", "/daftar"]) {
      await guest.goto(path);
      await checkAccessibility(guest, path);
    }
    const { page: admin } = await enter(s, "ADMIN");
    for (const path of ["/admin", "/loket", "/jadwal", "/admin/laporan"]) {
      await admin.goto(path);
      await admin.locator("h1").waitFor();
      await checkAccessibility(admin, path);
    }
    const { page: doctor } = await enter(s, "DOCTOR");
    await checkAccessibility(doctor, "/dokter");
    const { page: patient } = await enter(s, "PATIENT", PHONE);
    for (const path of ["/dashboard", "/riwayat"]) {
      await patient.goto(path);
      await checkAccessibility(patient, path);
    }
    const tv = await newPage(TV);
    await tv.goto(`/layar/${(await db.clinic.findUniqueOrThrow({ where: { id: s.clinicId } })).tvCode}`);
    await checkAccessibility(tv, "layar TV");
  });
});

it("tidak ada kesalahan JavaScript atau pelanggaran CSP di browser", () => {
  expect(problems).toEqual([]);
});
