import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient, UserRole } from "@/generated/prisma/client";
import { requireActor } from "@/server/auth/actor";
import { createAuth, type Auth } from "@/server/auth/auth";
import { handleAuthRequest } from "@/server/auth/handler";
import { MAX_LOGIN_ATTEMPTS } from "@/server/auth/login-attempts";
import { getDb } from "@/server/db";
import { resetPassword } from "@/server/services/staff";
import { createClinic, createPool } from "../helpers/fixtures";
import { cookieFrom, createLogin, PASSWORD, randomIp } from "../helpers/login";
import { getTestDatabaseUrl } from "../helpers/test-database-url";

const ORIGIN = "http://localhost:3000";
const HOUR = 3_600_000;
const pool = createPool();
let db: PrismaClient;
let auth: Auth;

beforeAll(() => {
  vi.stubEnv("DATABASE_URL", getTestDatabaseUrl());
  db = getDb();
  auth = createAuth(db, { BETTER_AUTH_SECRET: "rahasia-khusus-pengujian-bukan-untuk-server", BETTER_AUTH_URL: ORIGIN });
});
afterAll(async () => {
  await db.$disconnect();
  await pool.end();
  vi.unstubAllEnvs();
});

const post = (path: string, body: object, headers: Record<string, string> = {}) =>
  handleAuthRequest(
    new Request(`${ORIGIN}/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, "x-forwarded-for": randomIp(), ...headers },
      body: JSON.stringify(body),
    }),
    () => auth,
  );

const signIn = (email: string, password = PASSWORD, headers?: Record<string, string>) =>
  post("/sign-in/email", { email, password }, headers);

const actorFrom = (cookie: string) => requireActor({ auth, db }, new Headers({ cookie }));

async function loggedIn(role: UserRole = "PATIENT", clinic: Record<string, unknown> = {}) {
  const { clinicId } = await createClinic(pool, { patients: 0, clinic });
  const user = await createLogin(db, clinicId, role);
  const response = await signIn(user.email);
  expect(response.status).toBe(200);
  return { clinicId, user, cookie: cookieFrom(response), response };
}

const demo = (hoursOld: number) => ({
  created_at: new Date(Date.now() - hoursOld * HOUR),
  demo_expires_at: new Date(Date.now() + (2 - hoursOld) * HOUR),
});

describe("masuk", () => {
  it.each(["PATIENT", "DOCTOR", "RECEPTIONIST", "ADMIN"] as const)("mengenali %s beserta kliniknya", async (role) => {
    const { clinicId, user, cookie } = await loggedIn(role);
    expect(await actorFrom(cookie)).toEqual({ userId: user.id, clinicId, role, name: user.name });
  });

  it("memberi cookie yang tidak bisa dibaca JavaScript, dan tidak membocorkan hash", async () => {
    const { response } = await loggedIn();
    const session = response.headers.getSetCookie().find((cookie) => cookie.startsWith("queueup.session_token="));
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/SameSite=Lax/i);
    expect(JSON.stringify(await response.json())).not.toMatch(/password|hash/i);
  });

  it("menyimpan kata sandi hanya sebagai hash", async () => {
    const { user } = await loggedIn();
    const { password } = await db.authAccount.findFirstOrThrow({ where: { userId: user.id } });
    expect(password).toMatch(/^[0-9a-f]+:[0-9a-f]+$/);
    expect(password).not.toContain(PASSWORD);
  });

  it("tidak membedakan huruf besar pada email", async () => {
    const { user } = await loggedIn();
    expect((await signIn(user.email.toUpperCase())).status).toBe(200);
  });

  it("memberi jawaban yang sama untuk sandi salah dan email yang tidak ada", async () => {
    const { user } = await loggedIn();
    const [wrong, unknown] = [await signIn(user.email, "salah-sekali"), await signIn("tidak-ada@contoh.test")];
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect(await wrong.json()).toEqual(await unknown.json());
    expect(cookieFrom(wrong)).not.toContain("session_token");
  });

  it("menolak permintaan dari situs lain", async () => {
    const { user, cookie } = await loggedIn();
    for (const extra of [{}, { cookie }] as Record<string, string>[]) {
      const response = await signIn(user.email, PASSWORD, { Origin: "https://situs-lain.example", ...extra });
      expect(response.status).toBe(403);
    }
  });
});

describe("percobaan login dibatasi", () => {
  it("menerima paling banyak 10 per menit dari satu alamat, walau dikirim serentak", async () => {
    const headers = { "x-forwarded-for": randomIp() };
    const responses = await Promise.all(Array.from({ length: 25 }, () => signIn("tidak-ada@contoh.test", "x", headers)));
    const statuses = responses.map((response) => response.status);
    expect(statuses.filter((status) => status === 401)).toHaveLength(10);
    expect(statuses.filter((status) => status === 429)).toHaveLength(15);

    // Sandi yang benar pun ikut ditahan, sedangkan alamat lain tidak terpengaruh.
    const { user } = await loggedIn();
    expect((await signIn(user.email, PASSWORD, headers)).status).toBe(429);
  });

  it("menerima paling banyak 20 per 15 menit untuk satu akun, walau alamatnya selalu berganti", async () => {
    const [{ user, clinicId, cookie }, other] = [await loggedIn(), await loggedIn()];
    const responses = await Promise.all(Array.from({ length: 30 }, () => signIn(user.email, "salah-terus")));
    expect(responses.filter((response) => response.status === 401)).toHaveLength(MAX_LOGIN_ATTEMPTS);
    expect(responses.filter((response) => response.status === 429)).toHaveLength(10);
    // Huruf besar atau spasi bukan jalan keluar, dan sandi yang benar pun ikut ditahan.
    expect((await signIn(user.email.toUpperCase())).status).toBe(429);
    // Yang sudah masuk dan akun lain tidak terganggu.
    expect((await actorFrom(cookie)).userId).toBe(user.id);
    expect((await signIn(other.user.email)).status).toBe(200);
    expect(JSON.stringify(await pool.query("SELECT key FROM auth_rate_limits").then((r) => r.rows))).not.toContain(user.email);

    // Admin mengganti kata sandinya: langsung bisa masuk.
    const admin = await createLogin(db, clinicId, "ADMIN");
    const actor = { userId: admin.id, clinicId, role: "ADMIN" as const, name: admin.name };
    await db.$transaction((tx) => resetPassword(tx, actor, { userId: user.id, password: "sandi-baru-fiktif" }));
    expect((await signIn(user.email, "sandi-baru-fiktif")).status).toBe(200);
  });

  it("tahanan habis setelah 15 menit, dan masuk yang berhasil mengembalikan hitungan", async () => {
    const { user } = await loggedIn();
    await Promise.all(Array.from({ length: 25 }, () => signIn(user.email, "salah-terus")));
    expect((await signIn(user.email)).status).toBe(429);
    await pool.query("UPDATE auth_rate_limits SET last_request = last_request - 901000 WHERE key LIKE 'akun:%'");
    expect((await signIn(user.email)).status).toBe(200);
    for (let i = 0; i < MAX_LOGIN_ATTEMPTS; i++) await signIn(user.email, "salah-terus");
    expect((await signIn(user.email)).status).toBe(429);
  });

  it("email yang tidak terdaftar ditahan dengan cara yang sama", async () => {
    const email = `${crypto.randomUUID()}@contoh.test`;
    const statuses = (await Promise.all(Array.from({ length: 22 }, () => signIn(email, "x")))).map((response) => response.status);
    expect(statuses.filter((status) => status === 429)).toHaveLength(2);
  });
});

describe("akses dicabut saat itu juga", () => {
  it("setelah keluar, cookie lama tidak berlaku lagi", async () => {
    const { cookie } = await loggedIn();
    expect((await post("/sign-out", {}, { cookie })).status).toBe(200);
    await expect(actorFrom(cookie)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });

  it("setelah akun dinonaktifkan", async () => {
    const { user, cookie } = await loggedIn("RECEPTIONIST");
    await db.user.update({ where: { id: user.id }, data: { isActive: false } });
    await expect(actorFrom(cookie)).rejects.toMatchObject({ code: "ACCOUNT_INACTIVE" });
    const retry = await signIn(user.email);
    expect(retry.status).toBe(403);
    expect(await retry.json()).toMatchObject({ code: "ACCOUNT_INACTIVE" });
    expect(cookieFrom(retry)).not.toContain("session_token");
  });

  it("setelah peran diturunkan", async () => {
    const { user, cookie } = await loggedIn("ADMIN");
    await db.user.update({ where: { id: user.id }, data: { role: "PATIENT" } });
    expect((await actorFrom(cookie)).role).toBe("PATIENT");
  });

  it("setelah demo melewati batasnya, walaupun datanya belum dihapus", async () => {
    const { clinicId, user, cookie } = await loggedIn("ADMIN", demo(1));
    expect((await actorFrom(cookie)).clinicId).toBe(clinicId);
    await db.$executeRaw`UPDATE clinics SET demo_expires_at = clock_timestamp() WHERE id = ${clinicId}::uuid`;
    await expect(actorFrom(cookie)).rejects.toMatchObject({ code: "DEMO_EXPIRED" });
    const retry = await signIn(user.email);
    expect(await retry.json()).toMatchObject({ code: "DEMO_EXPIRED" });
    // Akun masih ada, jadi penolakannya memang bukan karena penghapusan.
    expect(await db.user.count({ where: { id: user.id } })).toBe(1);
  });

  it("setelah sesi login habis masa berlakunya", async () => {
    const { user, cookie } = await loggedIn();
    await db.authSession.updateMany({ where: { userId: user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(actorFrom(cookie)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });
});

describe("cookie palsu", () => {
  it("menolak tanpa cookie, token asal, dan tanda tangan yang diubah", async () => {
    const { user, cookie } = await loggedIn();
    const { token } = await db.authSession.findFirstOrThrow({ where: { userId: user.id } });
    const tampered = cookie.replace(/(session_token=[^.]+\.)./, (_, start) => `${start}${cookie.includes(`${start}A`) ? "B" : "A"}`);
    expect(tampered).not.toBe(cookie);
    for (const fake of ["", "queueup.session_token=asal", `queueup.session_token=${token}`, tampered]) {
      await expect(actorFrom(fake)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    }
  });
});

describe("pembuatan akun", () => {
  it("tertutup dari luar, juga bila pengaman jalurnya dilewati", async () => {
    const body = { name: "Penyusup", email: "penyusup@contoh.test", password: PASSWORD, role: "ADMIN" };
    expect((await post("/sign-up/email", body)).status).toBe(404);
    const direct = await auth.handler(new Request(`${ORIGIN}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, "x-forwarded-for": randomIp() },
      body: JSON.stringify(body),
    }));
    expect(direct.status).toBe(400);
    expect(await db.user.count({ where: { email: body.email } })).toBe(0);
  });

  it("tidak meninggalkan akun setengah jadi bila email sudah dipakai atau transaksi gagal", async () => {
    const { clinicId, user } = await loggedIn();
    const before = [await db.user.count(), await db.authAccount.count()];
    const { createAccount } = await import("@/server/services/accounts");
    const input = { clinicId, name: "Kembar", role: "PATIENT" as const, password: PASSWORD };
    await expect(db.$transaction((tx) => createAccount(tx, { ...input, email: ` ${user.email.toUpperCase()}` }))).rejects.toMatchObject({ code: "P2002" });
    await expect(db.$transaction(async (tx) => {
      await createAccount(tx, { ...input, email: "gagal@contoh.test" });
      throw new Error("sengaja gagal");
    })).rejects.toThrow("sengaja gagal");
    expect([await db.user.count(), await db.authAccount.count()]).toEqual(before);
  });

  it("menghapus sesi dan akun login bersama demo yang kedaluwarsa", async () => {
    const { clinicId, user } = await loggedIn("PATIENT", demo(1));
    await db.$executeRaw`UPDATE clinics SET demo_expires_at = clock_timestamp() WHERE id = ${clinicId}::uuid`;
    await db.$executeRaw`DELETE FROM clinics WHERE id = ${clinicId}::uuid`;
    expect(await db.authSession.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.authAccount.count({ where: { userId: user.id } })).toBe(0);
  });
});
