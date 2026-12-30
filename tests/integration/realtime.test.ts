import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as userToken } from "@/app/api/realtime/route";
import { GET as tvToken } from "@/app/api/layar/[kode]/realtime/route";
import type { PrismaClient } from "@/generated/prisma/client";
import { parseRealtimeEnv } from "@/lib/env";
import { openLiveConnection, type LiveStatus, type RealtimeAccess } from "@/lib/live-connection";
import { getDb } from "@/server/db";
import { getRealtimeAccess } from "@/server/realtime/access";
import { listenOnce } from "@/server/realtime/self-test";
import { createRealtimeToken } from "@/server/realtime/token";
import { bookOnline } from "@/server/services/reservations";
import { addQuota, cancelSession, closeRegistration } from "@/server/services/sessions";
import { createHttpAuth, ORIGIN } from "../helpers/auth-http";
import { canListen, readToken, startFakeRealtime, type FakeRealtime } from "../helpers/fake-realtime";
import { createPool } from "../helpers/fixtures";
import { cookieFrom, createLogin, PASSWORD, randomIp } from "../helpers/login";
import { REALTIME_ENV, TEST_KEY } from "../helpers/realtime-key";
import { addSession, book, createScenario } from "../helpers/scenario";
import { getTestDatabaseUrl } from "../helpers/test-database-url";

const pool = createPool();
let db: PrismaClient;
beforeAll(() => {
  vi.stubEnv("DATABASE_URL", getTestDatabaseUrl());
  vi.stubEnv("BETTER_AUTH_URL", ORIGIN);
  vi.stubEnv("BETTER_AUTH_SECRET", "rahasia-khusus-pengujian-bukan-untuk-server");
  for (const [name, value] of Object.entries(REALTIME_ENV)) vi.stubEnv(name, value);
  db = getDb();
});
afterAll(async () => {
  await db.$disconnect();
  await pool.end();
  vi.unstubAllEnvs();
});

const signals = async (clinicId: string) =>
  (await pool.query("SELECT topic, event, payload, private, extension FROM realtime.messages WHERE topic = $1 ORDER BY inserted_at", [`klinik:${clinicId}`])).rows;

describe("sinyal dari database", () => {
  it("terkirim satu kali per transaksi, tanpa data pasien", async () => {
    const s = await createScenario(pool, { patients: 5 });
    const start = (await signals(s.clinicId)).length;
    for (let i = 0; i < 5; i++) await book(db, s, i);
    // Lima nomor batal sekaligus tetap satu sinyal.
    await db.$transaction((tx) => cancelSession(tx, s.actors.ADMIN, { sessionId: s.sessionId, reason: "Dokter sakit" }));
    const sent = (await signals(s.clinicId)).slice(start);
    expect(sent).toHaveLength(6);
    const first = sent[0].payload.version;
    sent.forEach((signal, index) =>
      expect(signal).toEqual({
        topic: `klinik:${s.clinicId}`, event: "berubah", private: true, extension: "broadcast",
        payload: { sessionId: s.sessionId, version: first + index },
      }));
  });

  it("tidak terkirim bila transaksinya gagal", async () => {
    const s = await createScenario(pool);
    const before = await signals(s.clinicId);
    await expect(db.$transaction(async (tx) => {
      await bookOnline(tx, s.actors.PATIENT, { sessionId: s.sessionId });
      throw new Error("sengaja gagal");
    })).rejects.toThrow("sengaja gagal");
    expect(await signals(s.clinicId)).toEqual(before);
  });

  it("terkirim juga untuk kuota dan status sesi, dengan versi yang selalu naik saat serentak", async () => {
    const s = await createScenario(pool, { patients: 20, quota: 30 });
    const start = (await signals(s.clinicId)).length;
    await Promise.all(s.patients.map((p) => db.$transaction((tx) => bookOnline(tx, p.actor, { sessionId: s.sessionId }))));
    await db.$transaction((tx) => addQuota(tx, s.actors.ADMIN, { sessionId: s.sessionId, amount: 1, reason: "Uji", expectedCapacity: 30 }));
    await db.$transaction((tx) => closeRegistration(tx, s.actors.ADMIN, { sessionId: s.sessionId }));
    const versions = (await signals(s.clinicId)).slice(start).map((x) => x.payload.version as number);
    expect(versions).toHaveLength(22);
    expect(new Set(versions).size).toBe(22);
    expect(Math.max(...versions) - Math.min(...versions)).toBe(21);
  });

  it("gangguan Supabase tidak menggagalkan reservasi, begitu juga bila Supabase tidak ada", async () => {
    const s = await createScenario(pool, { patients: 2 });
    const definition = (await pool.query("SELECT pg_get_functiondef('realtime.send(jsonb,text,text,boolean)'::regprocedure) AS sql")).rows[0].sql as string;
    try {
      await pool.query(`CREATE OR REPLACE FUNCTION realtime.send(payload jsonb, event text, topic text, private boolean DEFAULT true) RETURNS void
                        LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'kuota pesan habis'; END $$`);
      await book(db, s, 0);
      await pool.query("DROP FUNCTION realtime.send(jsonb, text, text, boolean)");
      await book(db, s, 1);
    } finally {
      await pool.query(definition);
    }
    expect(await db.queueRecord.count({ where: { practiceSessionId: s.sessionId } })).toBe(2);
  });
});

describe("siapa boleh mendengar", () => {
  it("hanya channel klinik yang tertulis di tokennya", async () => {
    const [mine, other] = [crypto.randomUUID(), crypto.randomUUID()];
    const claims = { role: "authenticated", clinic_id: mine };
    expect(await canListen(pool, claims, `klinik:${mine}`)).toBe(true);
    expect(await canListen(pool, claims, `klinik:${other}`)).toBe(false);
    expect(await canListen(pool, claims, "klinik:")).toBe(false);
    expect(await canListen(pool, { role: "authenticated" }, `klinik:${mine}`)).toBe(false);
    expect(await canListen(pool, { role: "authenticated" }, "klinik:")).toBe(false);
    expect(await canListen(pool, claims, `klinik:${mine}`, "presence")).toBe(false);
  });

  it("tidak seorang pun bisa mengirim, dan tabel aplikasi tetap tertutup", async () => {
    const clinicId = crypto.randomUUID();
    const client = await pool.connect();
    const attempt = async (sql: string, values: unknown[] = []) => {
      await client.query("SAVEPOINT coba");
      const result = await client.query(sql, values).then((r) => r.rowCount, (e: Error) => e.message);
      await client.query("ROLLBACK TO SAVEPOINT coba");
      return result;
    };
    try {
      await client.query("BEGIN");
      // Supabase memberi izin tabel ke peran ini secara bawaan, jadi yang menahan harus RLS.
      await client.query("GRANT USAGE ON SCHEMA public TO authenticated; GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated");
      await client.query("SELECT set_config('request.jwt.claims', $1, true), set_config('realtime.topic', $2, true)", [JSON.stringify({ clinic_id: clinicId }), `klinik:${clinicId}`]);
      await client.query("SET LOCAL ROLE authenticated");
      expect(await attempt("INSERT INTO realtime.messages (topic, extension) VALUES ($1, 'broadcast')", [`klinik:${clinicId}`])).toMatch(/row-level security/);
      expect(await attempt("SELECT 1 FROM patient_profiles")).toBe(0);
      expect(await attempt("SELECT 1 FROM clinics")).toBe(0);
      expect(await attempt("UPDATE practice_sessions SET version = 0")).toBe(0);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});

describe("token", () => {
  const HOUR = 3_600_000;

  it("ditandatangani ES256, berumur 5 menit, dan tidak berisi identitas siapa pun", () => {
    const now = new Date();
    const { token, expiresAt } = createRealtimeToken(TEST_KEY, { clinicId: "klinik-a", now, demoExpiresAt: null });
    const [header, body] = token.split(".").slice(0, 2).map((x) => JSON.parse(Buffer.from(x, "base64url").toString()));
    expect(header).toEqual({ alg: "ES256", typ: "JWT", kid: "kunci-uji" });
    expect(Object.keys(body).toSorted()).toEqual(["clinic_id", "exp", "iat", "role"]);
    expect(readToken(token)).toMatchObject({ clinic_id: "klinik-a", role: "authenticated" });
    expect(expiresAt - now.getTime()).toBeLessThanOrEqual(5 * 60_000);
    expect(expiresAt - now.getTime()).toBeGreaterThan(5 * 60_000 - 1001);
    const forged = [token.split(".")[0], Buffer.from(JSON.stringify({ ...body, clinic_id: "klinik-b" })).toString("base64url"), token.split(".")[2]].join(".");
    expect(readToken(forged)).toBeNull();
  });

  it("tidak pernah melewati batas demo, dan ditolak setelah demo berakhir", async () => {
    const soon = new Date(Date.now() + 90_000);
    const { clinicId } = await createScenario(pool, { clinic: { created_at: new Date(soon.getTime() - 2 * HOUR), demo_expires_at: soon } });
    const access = await getRealtimeAccess(db, clinicId);
    expect(access!.expiresIn).toBeLessThanOrEqual(90_000);
    expect(access!.expiresIn).toBeGreaterThan(80_000);
    await pool.query("UPDATE clinics SET demo_expires_at = clock_timestamp() WHERE id = $1", [clinicId]);
    expect(await getRealtimeAccess(db, clinicId)).toBeNull();
  });

  it("untuk pengguna: kliniknya dari sesi login, dan ditolak tanpa login", async () => {
    const [mine, other] = [await createScenario(pool), await createScenario(pool)];
    const http = createHttpAuth(db);
    const user = await createLogin(db, mine.clinicId, "PATIENT");
    const cookie = cookieFrom(await http.post("/sign-in/email", { email: user.email, password: PASSWORD }));
    const ask = (headers: Record<string, string>) => userToken(new Request(`${ORIGIN}/api/realtime?clinicId=${other.clinicId}`, { headers }));
    const response = await ask({ cookie });
    expect(response.headers.get("cache-control")).toBe("no-store");
    const access = (await response.json()) as RealtimeAccess;
    expect(access.topic).toBe(`klinik:${mine.clinicId}`);
    expect(readToken(access.token)?.clinic_id).toBe(mine.clinicId);
    expect(JSON.stringify(access)).not.toContain(TEST_KEY.d);
    expect((await ask({})).status).toBe(401);
    await db.user.update({ where: { id: user.id }, data: { isActive: false } });
    expect((await ask({ cookie })).status).toBe(401);
  });

  it("untuk layar TV: hanya dengan kode yang benar, dan penebak ditahan", async () => {
    const s = await createScenario(pool);
    const { tvCode } = await db.clinic.findUniqueOrThrow({ where: { id: s.clinicId } });
    const ask = (kode: string, ip = randomIp()) =>
      tvToken(new Request(`${ORIGIN}/api/layar/x/realtime`, { headers: { "x-forwarded-for": ip } }), { params: Promise.resolve({ kode }) });
    const access = (await (await ask(tvCode)).json()) as RealtimeAccess;
    expect(readToken(access.token)).toMatchObject({ clinic_id: s.clinicId });
    const ip = randomIp();
    for (let i = 0; i < 20; i++) expect((await ask("0".repeat(64), ip)).status).toBe(404);
    expect((await ask("0".repeat(64), ip)).status).toBe(429);
  });

  it("204 bila Supabase belum dipakai, dan kesalahan jelas bila hanya sebagian yang terisi", async () => {
    expect(parseRealtimeEnv({ SUPABASE_URL: "", LAIN: "x" })).toBeNull();
    expect(() => parseRealtimeEnv({ ...REALTIME_ENV, SUPABASE_JWT_KEY: "" })).toThrow("SUPABASE_JWT_KEY");
    for (const bad of ["rahasia-lama-bersama", "{}", JSON.stringify({ ...TEST_KEY, d: undefined })]) {
      expect(() => parseRealtimeEnv({ ...REALTIME_ENV, SUPABASE_JWT_KEY: bad })).toThrow(/SUPABASE_JWT_KEY: (?!.*rahasia)/);
    }
    expect(() => parseRealtimeEnv({ ...REALTIME_ENV, SUPABASE_URL: "http://proyek.example" })).toThrow("SUPABASE_URL");
    const s = await createScenario(pool);
    const { tvCode } = await db.clinic.findUniqueOrThrow({ where: { id: s.clinicId } });
    vi.stubEnv("SUPABASE_URL", "").stubEnv("SUPABASE_PUBLISHABLE_KEY", "").stubEnv("SUPABASE_JWT_KEY", "");
    try {
      const response = await tvToken(new Request(`${ORIGIN}/x`), { params: Promise.resolve({ kode: tvCode }) });
      expect(response.status).toBe(204);
    } finally {
      for (const [name, value] of Object.entries(REALTIME_ENV)) vi.stubEnv(name, value);
    }
  });
});

describe("sambungan klien, memakai pustaka resmi Supabase dan server tiruan", () => {
  let server: FakeRealtime;
  const closers: (() => void)[] = [];
  beforeAll(async () => { server = await startFakeRealtime(pool); });
  afterEach(() => closers.splice(0).forEach((close) => close()));
  afterAll(() => server.stop());

  function listen(clinicId: string, options: { sessionIds?: string[]; access?: () => Promise<RealtimeAccess | null> | RealtimeAccess | null } = {}) {
    const statuses: LiveStatus[] = [];
    const onChange = vi.fn();
    const asked = vi.fn(async () => {
      const access = options.access ? await options.access() : await getRealtimeAccess(db, clinicId);
      return access ? Response.json(access) : new Response(null, { status: 204 });
    });
    const close = openLiveConnection({
      source: "/uji", onChange, onStatus: (status) => statuses.push(status), retryMs: 200,
      sessionIds: () => options.sessionIds ?? null, fetch: asked as unknown as typeof fetch,
    });
    closers.push(close);
    return { statuses, onChange, asked, close, live: () => expect.poll(() => statuses.at(-1), { timeout: 10_000 }).toBe("live") };
  }

  it("menerima perubahan yang sudah tersimpan, dan hanya dari kliniknya", async () => {
    const [mine, other] = [await createScenario(pool, { patients: 2 }), await createScenario(pool)];
    const screen = listen(mine.clinicId);
    await screen.live();
    const start = screen.onChange.mock.calls.length;
    await book(db, other);
    await book(db, mine, 0);
    await expect.poll(() => screen.onChange.mock.calls.length).toBe(start + 1);
    await book(db, mine, 1);
    await expect.poll(() => screen.onChange.mock.calls.length).toBe(start + 2);
  });

  it("layar pasien mengabaikan sesi lain, sinyal dobel, dan sinyal yang terlambat tiba", async () => {
    const s = await createScenario(pool, { patients: 1 });
    const second = await addSession(pool, s, { startsIn: 400 });
    const screen = listen(s.clinicId, { sessionIds: [s.sessionId] });
    await screen.live();
    const start = screen.onChange.mock.calls.length;
    await book(db, s, 0, second);
    for (const version of [100, 100, 99, 101]) server.broadcast(`klinik:${s.clinicId}`, "berubah", { sessionId: s.sessionId, version });
    for (const bad of [null, "teks", {}, { sessionId: 5, version: 200 }, { sessionId: s.sessionId, version: "200" }]) {
      server.broadcast(`klinik:${s.clinicId}`, "berubah", bad);
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(screen.onChange.mock.calls.length).toBe(start + 2);
  });

  it("saat jaringan putus beralih ke pengecekan berkala, lalu tersambung lagi dan menyusul yang terlewat", async () => {
    const s = await createScenario(pool);
    const screen = listen(s.clinicId);
    await screen.live();
    server.dropConnections();
    await expect.poll(() => screen.statuses.includes("polling"), { timeout: 5_000 }).toBe(true);
    await book(db, s); // Terjadi selama terputus, jadi sinyalnya hilang.
    const before = screen.onChange.mock.calls.length;
    await screen.live();
    await expect.poll(() => screen.onChange.mock.calls.length).toBeGreaterThan(before);
  });

  it("server mati lalu hidup lagi", async () => {
    const s = await createScenario(pool);
    const screen = listen(s.clinicId);
    await screen.live();
    await server.stop();
    await expect.poll(() => screen.statuses.at(-1), { timeout: 5_000 }).toBe("polling");
    server = await startFakeRealtime(pool);
    await expect.poll(() => screen.statuses.at(-1), { timeout: 25_000 }).toBe("live");
  });

  it("token klinik lain ditolak server, dan layar tetap memakai pengecekan berkala", async () => {
    const [mine, other] = [await createScenario(pool), await createScenario(pool)];
    const screen = listen(mine.clinicId, {
      access: async () => ({ ...(await getRealtimeAccess(db, mine.clinicId))!, topic: `klinik:${other.clinicId}` }),
    });
    await expect.poll(() => server.joins.some((join) => join.topic.endsWith(other.clinicId) && !join.ok), { timeout: 5_000 }).toBe(true);
    await expect.poll(() => screen.statuses.at(-1)).toBe("polling");
    expect(screen.statuses).not.toContain("live");
  });

  it("saat token habis meminta token baru dan tersambung lagi", async () => {
    const s = await createScenario(pool);
    let first = true;
    const screen = listen(s.clinicId, {
      access: async () => {
        const access = (await getRealtimeAccess(db, s.clinicId))!;
        if (!first) return access;
        first = false;
        const { token } = createRealtimeToken(TEST_KEY, { clinicId: s.clinicId, now: new Date(), demoExpiresAt: new Date(Date.now() + 3000) });
        return { ...access, token, expiresIn: 200_000 };
      },
    });
    await screen.live();
    await expect.poll(() => screen.statuses.slice(-3), { timeout: 10_000 }).toEqual(["live", "polling", "live"]);
    expect(screen.asked.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("berhenti total saat demo berakhir atau real-time dimatikan, tanpa terus mencoba", async () => {
    const s = await createScenario(pool);
    const screen = listen(s.clinicId, { access: () => null });
    await expect.poll(() => screen.statuses).toEqual(["connecting", "polling"]);
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(screen.asked).toHaveBeenCalledOnce();
  });

  it("menutup sambungannya saat halaman ditinggalkan", async () => {
    const s = await createScenario(pool);
    const screen = listen(s.clinicId);
    await screen.live();
    const before = server.listenerCount();
    screen.close();
    await expect.poll(() => server.listenerCount(), { timeout: 5_000 }).toBeLessThan(before);
  });
});

describe("pemeriksaan mandiri npm run db:check", () => {
  let server: FakeRealtime;
  beforeAll(async () => { server = await startFakeRealtime(pool); });
  afterAll(() => server.stop());

  it("lulus bila sinyal sampai dan token klinik lain ditolak", async () => {
    expect(await listenOnce(db)).toMatch(/^sinyal sampai dalam \d+ ms, dan token klinik lain ditolak$/);
  });

  it("gagal bila database tidak mengirim sinyal, walaupun tersambung", async () => {
    const silent = { $queryRaw: db.$queryRaw.bind(db), $executeRaw: async () => 0 } as unknown as PrismaClient;
    await expect(listenOnce(silent)).rejects.toThrow("sinyal dari database tidak sampai");
  }, 25_000);
});
