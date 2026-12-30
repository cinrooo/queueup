import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { getDb } from "@/server/db";
import { findMainClinicId } from "@/server/services/accounts";
import { createHttpAuth } from "../helpers/auth-http";
import { createClinic, createPool } from "../helpers/fixtures";
import { cookieFrom, randomIp } from "../helpers/login";
import { getTestDatabaseUrl } from "../helpers/test-database-url";

const pool = createPool();
let db: PrismaClient;
let http: ReturnType<typeof createHttpAuth>;

beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", getTestDatabaseUrl());
  db = getDb();
  http = createHttpAuth(db);
  await createClinic(pool, { patients: 0 });
});
afterAll(async () => {
  await db.$disconnect();
  await pool.end();
  vi.unstubAllEnvs();
});

const input = (extra: object = {}) => ({
  name: "Pasien Baru", phone: "+62 812-3456-7890", email: `${crypto.randomUUID()}@contoh.test`, password: "sandi-fiktif-123", ...extra,
});

describe("pendaftaran pasien", () => {
  it("langsung masuk sebagai pasien klinik utama, lengkap dengan profilnya", async () => {
    const data = input();
    const response = await http.post("/register", data);
    expect(response.status).toBe(200);
    const actor = await http.actorFrom(cookieFrom(response));
    expect(actor).toMatchObject({ role: "PATIENT", clinicId: await findMainClinicId(db) });
    expect(await db.patientProfile.findFirst({ where: { userId: actor.userId } })).toMatchObject({ name: "Pasien Baru", phone: "081234567890" });
    expect((await http.post("/sign-in/email", { email: data.email, password: data.password })).status).toBe(200);
  });

  it("mengabaikan peran, klinik, dan status yang disisipkan dari browser", async () => {
    const other = await createClinic(pool, { patients: 0 });
    const response = await http.post("/register", input({
      role: "ADMIN", clinicId: other.clinicId, clinic_id: other.clinicId, isActive: false, emailVerified: true, id: other.receptionistId,
    }));
    const actor = await http.actorFrom(cookieFrom(response));
    expect(actor).toMatchObject({ role: "PATIENT", clinicId: await findMainClinicId(db) });
    expect(await db.user.findUnique({ where: { id: actor.userId } })).toMatchObject({ role: "PATIENT", isActive: true, emailVerified: false });
  });

  it("layanannya sendiri juga tidak menerima peran dari pemanggilnya", async () => {
    const { registerPatient } = await import("@/server/services/accounts");
    const user = await registerPatient(db, { ...input(), role: "ADMIN", clinicId: crypto.randomUUID() } as ReturnType<typeof input>);
    expect(user).toMatchObject({ role: "PATIENT", clinicId: await findMainClinicId(db) });
  });

  it("menjelaskan dengan jelas bila klinik utama belum dibuat", async () => {
    const empty = { clinic: { findFirst: async () => null } } as unknown as PrismaClient;
    await expect(findMainClinicId(empty)).rejects.toMatchObject({ code: "NO_CLINIC" });
  });

  it("email yang sama hanya diterima sekali, juga saat dikirim serentak", async () => {
    const data = input();
    const responses = await Promise.all(Array.from({ length: 5 }, () => http.post("/register", data)));
    expect(responses.map((r) => r.status).toSorted()).toEqual([200, 409, 409, 409, 409]);
    expect(await responses.find((r) => r.status === 409)!.json()).toMatchObject({ code: "EMAIL_TAKEN" });
    const upper = await http.post("/register", { ...data, email: data.email.toUpperCase() });
    expect(upper.status).toBe(409);
    const users = await db.user.findMany({ where: { email: data.email }, include: { patientProfile: true, authAccounts: true } });
    expect(users).toHaveLength(1);
    expect(users[0]!.authAccounts).toHaveLength(1);
    // Yang gagal tidak meninggalkan profil tanpa pemilik.
    expect(await db.patientProfile.count({ where: { name: data.name, userId: null } })).toBe(0);
  });

  it.each([
    [{ name: "" }], [{ name: "A" }], [{ name: "x".repeat(81) }], [{ name: "Nama\u0000Aneh" }], [{ phone: "123" }], [{ phone: "bukan nomor" }],
    [{ email: "bukan-email" }], [{ password: "pendek" }], [{ password: "x".repeat(129) }], [{ password: 12345678 }], [{ name: ["a", "b"] }],
  ])("menolak isian %j", async (extra) => {
    const before = await db.user.count();
    expect((await http.post("/register", input(extra))).status).toBe(400);
    expect(await db.user.count()).toBe(before);
  });

  it("dibatasi 5 kali per menit dari satu alamat", async () => {
    const headers = { "x-forwarded-for": randomIp() };
    const statuses = [];
    for (let i = 0; i < 7; i++) statuses.push((await http.post("/register", input({ password: "x" }), headers)).status);
    expect(statuses).toEqual([400, 400, 400, 400, 400, 429, 429]);
  });
});
