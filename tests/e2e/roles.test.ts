import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient, UserRole } from "@/generated/prisma/client";
import { getDb } from "@/server/db";
import { createClinic, createPool } from "../helpers/fixtures";
import { cookieFrom, createLogin, PASSWORD, randomIp } from "../helpers/login";
import { SERVER_URL } from "../helpers/start-server";
import { getTestDatabaseUrl } from "../helpers/test-database-url";

const pool = createPool();
let db: PrismaClient;
let clinicId: string;

beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", getTestDatabaseUrl());
  db = getDb();
  clinicId = (await createClinic(pool, { patients: 0 })).clinicId;
});
afterAll(async () => {
  await db.$disconnect();
  await pool.end();
  vi.unstubAllEnvs();
});

const HOME: Record<UserRole, string> = {
  PATIENT: "/dashboard", DOCTOR: "/dokter", RECEPTIONIST: "/loket", ADMIN: "/admin",
};
const PAGES = Object.values(HOME);
const ADMIN_PAGES = ["laporan", "dokter", "jadwal-mingguan", "klinik", "akun", "ketidakhadiran", "log"].map((name) => `/admin/${name}`);

const open = (path: string, cookie = "") =>
  fetch(SERVER_URL + path, { redirect: "manual", headers: cookie ? { cookie } : {} });

const target = (response: Response) => {
  const location = response.headers.get("location");
  return location && new URL(location, SERVER_URL).pathname;
};

const post = (path: string, body: object, headers: Record<string, string> = {}) =>
  fetch(`${SERVER_URL}/api/auth${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: SERVER_URL, "x-forwarded-for": randomIp(), ...headers },
    body: JSON.stringify(body),
  });

async function login(role: UserRole) {
  const user = await createLogin(db, clinicId, role);
  const response = await post("/sign-in/email", { email: user.email, password: PASSWORD });
  expect(response.status).toBe(200);
  return { user, cookie: cookieFrom(response) };
}

describe("halaman yang dilindungi, lewat server sungguhan", () => {
  it.each(PAGES)("%s menolak pengunjung tanpa login dan dengan cookie palsu", async (path) => {
    expect(target(await open(path))).toBe("/masuk");
    // Cookie palsu lolos dari proxy, jadi ini membuktikan pemeriksaan di halamannya.
    expect(target(await open(path, "queueup.session_token=palsu.palsu"))).toBe("/masuk");
  });

  it.each(Object.keys(HOME) as UserRole[])("%s hanya bisa membuka halamannya sendiri", async (role) => {
    const { user, cookie } = await login(role);
    const allowed = role === "ADMIN" ? ["/loket", "/admin"] : [HOME[role]];
    for (const path of PAGES) {
      const response = await open(path, cookie);
      const html = await response.text();
      if (allowed.includes(path)) {
        expect(response.status, path).toBe(200);
        expect(html).toContain(user.name);
        expect(response.headers.get("cache-control")).toMatch(/no-store/);
      } else {
        expect(target(response), path).toBe(HOME[role]);
        expect(html).not.toContain(user.name);
      }
    }
    for (const path of ["/jadwal", "/loket/sesi/00000000-0000-4000-8000-000000000000"]) {
      const response = await open(path, cookie);
      if (role === "RECEPTIONIST" || role === "ADMIN") expect(response.status, path).toBe(path === "/jadwal" ? 200 : 404);
      else expect(target(response), path).toBe(HOME[role]);
    }
    for (const path of [...ADMIN_PAGES, "/dokter/ringkasan"]) {
      const response = await open(path, cookie);
      if (role === (path === "/dokter/ringkasan" ? "DOCTOR" : "ADMIN")) expect(response.status, path).toBe(200);
      else expect(target(response), path).toBe(HOME[role]);
    }
    const csv = await open("/admin/laporan/unduh", cookie);
    expect(csv.status).toBe(role === "ADMIN" ? 200 : 403);
    if (role === "ADMIN") {
      expect(csv.headers.get("content-disposition")).toMatch(/^attachment; filename="laporan-queueup-/);
      expect((await open("/admin/laporan/unduh?dari=2027-13-01", cookie)).status).toBe(400);
    }
    expect(target(await open("/masuk", cookie))).toBe(HOME[role]);
  });

  it("menutup semua halaman setelah keluar dan setelah akun dinonaktifkan", async () => {
    const first = await login("ADMIN");
    expect((await post("/sign-out", {}, { cookie: first.cookie })).status).toBe(200);
    expect(target(await open("/admin", first.cookie))).toBe("/masuk");

    const second = await login("ADMIN");
    await db.user.update({ where: { id: second.user.id }, data: { isActive: false } });
    expect((await open("/admin", second.cookie)).headers.get("location")).toContain("alasan=account_inactive");
  });

  it("menolak login yang dikirim dari situs lain", async () => {
    const user = await createLogin(db, clinicId);
    const response = await post("/sign-in/email", { email: user.email, password: PASSWORD }, { Origin: "https://situs-lain.example" });
    expect(response.status).toBe(403);
    expect(cookieFrom(response)).toBe("");
  });

  it("mengirim header keamanan di setiap halaman", async () => {
    for (const path of ["/", "/masuk", "/api/auth/get-session"]) {
      const { headers } = await open(path);
      expect(headers.get("x-frame-options"), path).toBe("DENY");
      expect(headers.get("x-content-type-options"), path).toBe("nosniff");
      expect(headers.get("x-powered-by"), path).toBeNull();
      if (!path.startsWith("/api")) expect(headers.get("content-security-policy"), path).toMatch(/script-src 'self' 'nonce-/);
    }
  });

  it("setiap script halaman membawa nonce yang sama dengan kebijakannya", async () => {
    for (const path of ["/", "/masuk", "/daftar"]) {
      const response = await open(path);
      const nonce = /'nonce-([\w-]+)'/.exec(response.headers.get("content-security-policy")!)![1];
      const scripts = (await response.text()).match(/<script\b[^>]*>/g)!;
      expect(scripts.length).toBeGreaterThan(0);
      for (const script of scripts) expect(script, path).toContain(`nonce="${nonce}"`);
    }
  });

  it("unduhan laporan tertutup tanpa login", async () => {
    expect(target(await open("/admin/laporan/unduh"))).toBe("/masuk");
    expect((await open("/admin/laporan/unduh", "queueup.session_token=palsu.palsu")).status).toBe(401);
  });

  it("menutup jalur Better Auth yang tidak dipakai", async () => {
    const { cookie } = await login("PATIENT");
    for (const path of ["/sign-up/email", "/update-user", "/change-email", "/delete-user"]) {
      expect((await post(path, { role: "ADMIN" }, { cookie })).status, path).toBe(404);
    }
    expect((await open("/api/auth/get-session", cookie)).status).toBe(404);
  });
});
