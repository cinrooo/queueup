import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createClinic, createPool, getSession } from "../helpers/fixtures";
import { getTestDatabaseUrl } from "../helpers/test-database-url";

const pool = createPool();
let db: PrismaClient;

beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", getTestDatabaseUrl());
  db = (await import("@/server/db")).getDb();
});
afterAll(async () => {
  await db.$disconnect();
  await pool.end();
  vi.unstubAllEnvs();
});

describe("klien Prisma", () => {
  it("membaca relasi dan memakai jam database untuk created_at", async () => {
    vi.useFakeTimers({ now: new Date("2001-01-01T00:00:00Z"), toFake: ["Date"] });
    try {
      const { clinicId } = await createClinic(pool);
      const created = await db.room.create({ data: { clinicId, name: "Ruang Baru" }, include: { clinic: true } });
      expect(created.clinic.id).toBe(clinicId);
      expect(created.createdAt.getUTCFullYear()).toBeGreaterThan(2025);
    } finally {
      vi.useRealTimers();
    }
  });

  it("menyimpan dan membaca waktu tanpa bergeser, apa pun zona waktu servernya", async () => {
    const { clinicId } = await createClinic(pool);
    const readAt = new Date("2027-01-04T01:00:00.123Z");
    const user = await db.user.findFirstOrThrow({ where: { clinicId } });
    await db.patientProfile.create({ data: { clinicId, userId: null, name: "Fiktif", phone: "0", onlineBlockedUntil: readAt } });
    const [exact] = await db.$queryRaw<{ same: boolean; value: Date }[]>`
      SELECT online_blocked_until = '2027-01-04T01:00:00.123Z'::timestamptz AS same, online_blocked_until AS value
      FROM patient_profiles WHERE clinic_id = ${clinicId}::uuid AND online_blocked_until IS NOT NULL`;
    expect(exact).toEqual({ same: true, value: readAt });
    expect(Math.abs(user.createdAt.getTime() - Date.now())).toBeLessThan(60_000);
  });

  it("menjalankan pengambilan nomor di dalam transaksi dan membatalkannya bila gagal", async () => {
    const clinic = await createClinic(pool);
    await expect(
      db.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<{ last_number: number }[]>`
          UPDATE practice_sessions SET last_number = last_number + 1
          WHERE id = ${clinic.sessionId}::uuid AND status = 'OPEN' AND booked_count < quota + extra_quota
          RETURNING last_number`;
        expect(rows).toEqual([{ last_number: 1 }]);
        throw new Error("sengaja gagal");
      }),
    ).rejects.toThrow("sengaja gagal");
    expect((await getSession(pool, clinic.sessionId)).last_number).toBe(0);
  });
});
