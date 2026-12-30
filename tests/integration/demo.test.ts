import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { GET as cron } from "@/app/api/cron/harian/route";
import { getDb } from "@/server/db";
import type { Actor } from "@/server/policies/authorize";
import { getTvData, type TvData } from "@/server/queries/tv";
import { runDailyJobs } from "@/server/services/daily";
import { createDemo, demoTick, MAX_DEMOS } from "@/server/services/demo";
import { cancelAppointment } from "@/server/services/reservations";
import { createHttpAuth } from "../helpers/auth-http";
import { createPool, getSession } from "../helpers/fixtures";
import { cookieFrom, createLogin, PASSWORD, randomIp } from "../helpers/login";
import { addSession, book, createScenario, putInto, shiftSession } from "../helpers/scenario";
import { getTestDatabaseUrl } from "../helpers/test-database-url";

const pool = createPool();
let db: PrismaClient;
let http: ReturnType<typeof createHttpAuth>;

beforeAll(() => {
  vi.stubEnv("DATABASE_URL", getTestDatabaseUrl());
  db = getDb();
  http = createHttpAuth(db);
});
afterAll(async () => {
  await db.$disconnect();
  await pool.end();
  vi.unstubAllEnvs();
});

async function startDemo() {
  const response = await http.post("/demo/start", {});
  expect(response.status).toBe(200);
  const cookie = cookieFrom(response);
  return { cookie, actor: await http.actorFrom(cookie) };
}
const expire = (clinicId: string) => pool.query("UPDATE clinics SET demo_expires_at = clock_timestamp() WHERE id = $1", [clinicId]);
const tick = (actor: Actor, tab: string) => db.$transaction((tx) => demoTick(tx, actor, tab));
const runningSession = async (clinicId: string): Promise<string> =>
  (await pool.query("SELECT id FROM practice_sessions WHERE clinic_id = $1 AND starts_at <= now() AND status = 'OPEN'", [clinicId])).rows[0].id;

describe("demo", () => {
  it("berisi satu sesi berjalan dan satu sesi yang masih bisa dipesan online", async () => {
    const { actor } = await startDemo();
    expect(actor.role).toBe("PATIENT");
    const { rows } = await pool.query(
      `SELECT s.status, s.starts_at <= now() AS running, s.ends_at > now() + interval '2 hours' AS outlives,
              s.starts_at >= now() + interval '3 hours' AS bookable, s.booked_count,
              (SELECT array_agg(q.status::text ORDER BY q.number) FROM queue_records q WHERE q.practice_session_id = s.id) AS statuses
       FROM practice_sessions s WHERE s.clinic_id = $1 AND s.status <> 'COMPLETED' ORDER BY s.starts_at`, [actor.clinicId]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ running: true, outlives: true });
    expect(rows[0].statuses).toEqual(["COMPLETED", "COMPLETED", "IN_CONSULTATION", ...Array(6).fill("WAITING")]);
    expect(rows[1]).toMatchObject({ running: false, bookable: true, booked_count: 0 });
    const life = await pool.query("SELECT demo_expires_at <= created_at + interval '2 hours' AS ok FROM clinics WHERE id = $1", [actor.clinicId]);
    expect(life.rows[0].ok).toBe(true);
  });

  it("berganti peran hanya di dalam demo yang sama, dan mematikan sesi lama", async () => {
    const { cookie, actor } = await startDemo();
    await startDemo();
    let current = cookie;
    for (const role of ["RECEPTIONIST", "DOCTOR", "ADMIN", "PATIENT"] as const) {
      const response = await http.post("/demo/role", { role }, { cookie: current });
      expect(response.status).toBe(200);
      await expect(http.actorFrom(current)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
      current = cookieFrom(response);
      expect(await http.actorFrom(current)).toMatchObject({ role, clinicId: actor.clinicId });
    }
    expect((await http.actorFrom(current)).userId).toBe(actor.userId);
  });

  it("akun sungguhan tidak bisa memakai jalur ganti peran", async () => {
    const s = await createScenario(pool);
    const user = await createLogin(db, s.clinicId, "PATIENT");
    const cookie = cookieFrom(await http.post("/sign-in/email", { email: user.email, password: PASSWORD }));
    expect((await http.post("/demo/role", { role: "ADMIN" }, { cookie })).status).toBe(403);
    expect((await http.actorFrom(cookie)).role).toBe("PATIENT");
    // Juga bila klinik utama kebetulan punya admin dengan alamat berpola demo.
    const admin = await createLogin(db, s.clinicId, "ADMIN");
    await db.user.update({ where: { id: admin.id }, data: { email: `admin@${s.clinicId}.demo.test` } });
    expect((await http.post("/demo/role", { role: "ADMIN" }, { cookie })).status).toBe(403);
    expect((await http.post("/demo/role", { role: "ADMIN" })).status).toBe(401);
    expect((await http.post("/demo/role", { role: "SUPERADMIN" }, { cookie })).status).toBe(400);
  });

  it("akun demo tidak bisa dimasuki lewat halaman login", async () => {
    const { actor } = await startDemo();
    for (const password of ["", "null", PASSWORD]) {
      expect((await http.post("/sign-in/email", { email: `admin@${actor.clinicId}.demo.test`, password })).status).toBe(401);
    }
  });

  it("ditolak di semua jalur setelah 2 jam, walaupun datanya masih ada", async () => {
    const { cookie, actor } = await startDemo();
    const { rows } = await pool.query("SELECT tv_code FROM clinics WHERE id = $1", [actor.clinicId]);
    await expire(actor.clinicId);
    await expect(http.actorFrom(cookie)).rejects.toMatchObject({ code: "DEMO_EXPIRED" });
    expect((await http.post("/demo/role", { role: "ADMIN" }, { cookie })).status).toBe(403);
    expect(await tick(actor, crypto.randomUUID())).toEqual({ driving: false, step: null });
    expect(await getTvData(db, rows[0].tv_code, randomIp())).toBe("NOT_FOUND");
    expect(await db.user.count({ where: { clinicId: actor.clinicId } })).toBeGreaterThan(5);
  });

  it("dibatasi 10 kali per jam dari satu alamat", async () => {
    const headers = { "x-forwarded-for": randomIp() };
    // Badan yang salah tetap dihitung, tanpa harus membuat 10 klinik.
    const statuses = [];
    for (let i = 0; i < 11; i++) statuses.push((await http.post("/demo/start", [1], headers)).status);
    expect(statuses.slice(0, 10).every((status) => status === 400)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  it("paling banyak 100, dan hanya yang menganggur yang diganti", async () => {
    await pool.query("UPDATE clinics SET demo_expires_at = clock_timestamp() WHERE demo_expires_at > clock_timestamp()");
    await pool.query("DELETE FROM clinics WHERE demo_expires_at IS NOT NULL");
    await pool.query(
      `INSERT INTO clinics (name, demo_expires_at, demo_last_active_at)
       SELECT 'Demo', now() + interval '1 hour', clock_timestamp() FROM generate_series(1, $1)`, [MAX_DEMOS]);
    await expect(createDemo(db)).rejects.toMatchObject({ code: "DEMO_FULL" });
    const idle = (await pool.query("SELECT id FROM clinics WHERE demo_expires_at IS NOT NULL OFFSET 40 LIMIT 1")).rows[0].id;
    await pool.query("UPDATE clinics SET demo_last_active_at = now() - interval '16 minutes' WHERE id = $1", [idle]);
    // Dua pengunjung serentak memperebutkan satu tempat.
    const results = await Promise.allSettled([createDemo(db), createDemo(db)]);
    expect(results.map((r) => r.status).toSorted()).toEqual(["fulfilled", "rejected"]);
    expect(await db.clinic.count({ where: { demoExpiresAt: { not: null } } })).toBe(MAX_DEMOS);
    expect(await db.clinic.count({ where: { id: idle } })).toBe(0);
    await pool.query("UPDATE clinics SET demo_expires_at = clock_timestamp() WHERE demo_expires_at > clock_timestamp()");
    await createDemo(db);
    expect(await db.clinic.count({ where: { demoExpiresAt: { not: null } } })).toBe(1);
  });
});

describe("satu tab penggerak", () => {
  it("hanya satu dari 10 tab serentak yang mendapat giliran", async () => {
    const { actor } = await startDemo();
    const results = await Promise.all(Array.from({ length: 10 }, () => tick(actor, crypto.randomUUID())));
    expect(results.filter((r) => r.driving)).toHaveLength(1);
  });

  it("diambil alih setelah 20 detik, dan tab lama tidak bisa mengubah apa pun lagi", async () => {
    const { actor } = await startDemo();
    const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
    const age = (seconds: number) => pool.query(
      "UPDATE clinics SET demo_lease_until = demo_lease_until - make_interval(secs => $2), demo_last_tick_at = demo_last_tick_at - make_interval(secs => $2) WHERE id = $1", [actor.clinicId, seconds]);
    expect((await tick(actor, first)).driving).toBe(true);
    await age(19);
    expect((await tick(actor, second)).driving).toBe(false);
    await age(1);
    expect((await tick(actor, second)).driving).toBe(true);
    await age(10);
    const logs = () => db.activityLog.count({ where: { clinicId: actor.clinicId } });
    const before = await logs();
    expect(await tick(actor, first)).toEqual({ driving: false, step: null });
    expect(await logs()).toBe(before);
  });

  it("tidak melangkah lebih cepat dari jaraknya, walaupun tab memaksa", async () => {
    const { actor } = await startDemo();
    const tab = crypto.randomUUID();
    await tick(actor, tab);
    const before = await db.activityLog.count({ where: { clinicId: actor.clinicId } });
    for (let i = 0; i < 5; i++) expect(await tick(actor, tab)).toEqual({ driving: true, step: null });
    expect(await db.activityLog.count({ where: { clinicId: actor.clinicId } })).toBe(before);
  });

  it("klinik sungguhan tidak pernah digerakkan", async () => {
    const s = await createScenario(pool);
    expect(await tick(s.actors.ADMIN, crypto.randomUUID())).toEqual({ driving: false, step: null });
  });

  it("menjalankan antrean 120 langkah tanpa melanggar aturan, dan tidak men-check-in pengunjung", async () => {
    const { actor } = await startDemo();
    const tab = crypto.randomUUID();
    const steps = new Map<string, number>();
    const sessionId = await runningSession(actor.clinicId);
    for (let i = 0; i < 120; i++) {
      const { driving, step } = await tick(actor, tab);
      expect(driving).toBe(true);
      const kind = step?.split(" ")[0] ?? "diam";
      steps.set(kind, (steps.get(kind) ?? 0) + 1);
      await pool.query("UPDATE clinics SET demo_last_tick_at = demo_last_tick_at - interval '30 seconds' WHERE id = $1", [actor.clinicId]);
      await pool.query(
        `UPDATE queue_records SET called_at = called_at - interval '30 seconds', started_at = started_at - interval '30 seconds'
         WHERE clinic_id = $1 AND status IN ('CALLED', 'IN_CONSULTATION')`, [actor.clinicId]);
    }
    expect([...steps.keys()]).toEqual(expect.arrayContaining(["Selesai", "Mulai", "Panggil", "Check-in", "Walk-in"]));
    const session = await getSession(pool, sessionId);
    expect(session.booked_count).toBe(session.actual_count);
    const visitor = await db.queueRecord.findFirst({ where: { practiceSessionId: sessionId, patient: { userId: actor.userId } } });
    expect(visitor).toMatchObject({ status: "WAITING", isPresent: false });
  });

  it("simulasi dan pengunjung yang mengubah nomor yang sama tidak saling merusak", async () => {
    const { actor } = await startDemo();
    const sessionId = await runningSession(actor.clinicId);
    const staff = await db.user.findFirstOrThrow({ where: { clinicId: actor.clinicId, role: "RECEPTIONIST" } });
    const receptionist: Actor = { userId: staff.id, clinicId: actor.clinicId, role: "RECEPTIONIST", name: staff.name };
    const waiting = await db.queueRecord.findMany({ where: { practiceSessionId: sessionId, status: "WAITING" } });
    const results = await Promise.allSettled([
      ...waiting.map((r) => db.$transaction((tx) => cancelAppointment(tx, receptionist, { recordId: r.id, reason: "Uji" }))),
      tick(actor, crypto.randomUUID()),
    ]);
    for (const result of results) if (result.status === "rejected") expect(result.reason).toMatchObject({ name: "RuleError" });
    const session = await getSession(pool, sessionId);
    expect(session.booked_count).toBe(session.actual_count);
  });
});

describe("layar TV", () => {
  const codeOf = async (clinicId: string): Promise<string> => (await pool.query("SELECT tv_code FROM clinics WHERE id = $1", [clinicId])).rows[0].tv_code;

  it("hanya berisi nomor, nama depan, ruangan, dan status", async () => {
    const s = await createScenario(pool, { patients: 3 });
    await pool.query("UPDATE patient_profiles SET name = 'Budi Rahasia Santoso', phone = '081299998888' WHERE clinic_id = $1", [s.clinicId]);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push(await book(db, s, i));
    await shiftSession(pool, s.sessionId, -190);
    await putInto(pool, ids[0]!, "CALLED");
    await putInto(pool, ids[1]!, "PRESENT");
    const data = (await getTvData(db, await codeOf(s.clinicId), randomIp())) as TvData;
    expect(data).toEqual({
      clinicName: "Klinik Fiktif",
      now: expect.closeTo(Date.now(), -4),
      waiting: 1,
      rows: [{
        letter: "A", room: "Ruang 1", next: ["A-002"],
        current: { number: "A-001", firstName: "Budi", status: "CALLED", callKey: `${ids[0]}:0:1` },
      }],
    });
    expect(JSON.stringify(data)).not.toMatch(/Rahasia|Santoso|0812/);
  });

  it("dokter dengan dua sesi hanya tampil dengan sesi yang sedang berjalan", async () => {
    const s = await createScenario(pool, { startsIn: 61 });
    await book(db, s);
    await shiftSession(pool, s.sessionId, -70);
    const later = await addSession(pool, s, { startsIn: 62, duration: 5 });
    await putInto(pool, await book(db, s, 0, later), "PRESENT");
    const data = (await getTvData(db, await codeOf(s.clinicId), randomIp())) as TvData;
    expect(data.rows).toEqual([expect.objectContaining({ letter: "A", next: [] })]);
  });

  it("menjawab sama untuk kode salah dan demo kedaluwarsa, lalu menahan penebak", async () => {
    const s = await createScenario(pool);
    const code = await codeOf(s.clinicId);
    const ip = randomIp();
    for (let i = 0; i < 20; i++) expect(await getTvData(db, `${i}`.padStart(64, "0"), ip)).toBe("NOT_FOUND");
    expect(await getTvData(db, "0".repeat(64), ip)).toBe("LIMITED");
    expect(await getTvData(db, code, ip)).toBe("LIMITED");
    expect(await getTvData(db, code, randomIp())).toMatchObject({ clinicName: "Klinik Fiktif" });
    await pool.query("UPDATE auth_rate_limits SET last_request = last_request - 61000 WHERE key = $1", [`layar:${ip}`]);
    expect(await getTvData(db, code, ip)).toMatchObject({ clinicName: "Klinik Fiktif" });
    expect(await getTvData(db, "' OR 1=1 --", randomIp())).toBe("NOT_FOUND");
  });
});

describe("pekerjaan harian", () => {
  it("membuang demo kedaluwarsa dan melaporkan selisih kuota tanpa memperbaikinya", async () => {
    const { actor } = await startDemo();
    await expire(actor.clinicId);
    const result = await runDailyJobs(db);
    expect(result.deletedDemos).toBeGreaterThanOrEqual(1);
    expect(result.quotaMismatches).toBe(0);
    expect(await db.clinic.count({ where: { id: actor.clinicId } })).toBe(0);
  });

  it("tertutup tanpa rahasia yang benar, juga bila rahasianya lupa dipasang", async () => {
    const secret = "rahasia-cron-khusus-uji";
    const call = async (authorization?: string) =>
      (await cron(new Request("http://localhost/api/cron/harian", { headers: authorization ? { authorization } : {} }))).status;
    vi.stubEnv("CRON_SECRET", "");
    expect(await call()).toBe(404);
    expect(await call("Bearer ")).toBe(404);
    expect(await call("Bearer undefined")).toBe(404);
    vi.stubEnv("CRON_SECRET", secret);
    expect(await call("Bearer salah")).toBe(404);
    expect(await call(`Bearer ${secret}`)).toBe(200);
  });
});
