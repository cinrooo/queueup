import { verify } from "node:crypto";
import { Client, type Pool } from "pg";
import { WebSocketServer, type WebSocket } from "ws";
import { REALTIME_ENV, REALTIME_PORT, TEST_PUBLIC_KEY } from "./realtime-key";
import { getTestDatabaseUrl } from "./test-database-url";

type Claims = { role?: string; clinic_id?: string; exp?: number };

export function readToken(token: string): Claims | null {
  const [header, body, signature] = token.split(".");
  if (!header || !body || !signature) return null;
  const valid = verify("sha256", Buffer.from(`${header}.${body}`), { key: TEST_PUBLIC_KEY, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"));
  if (!valid) return null;
  const claims = JSON.parse(Buffer.from(body, "base64url").toString()) as Claims;
  return claims.exp && claims.exp * 1000 > Date.now() ? claims : null;
}

/** Meniru cara Supabase memeriksa izin: menjalankan RLS sebagai pemegang token, lalu membatalkannya. */
export async function canListen(pool: Pool, claims: Claims, topic: string, extension = "broadcast"): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query("INSERT INTO realtime.messages (topic, extension) VALUES ($1, $2) RETURNING id", [topic, extension]);
    await client.query("SELECT set_config('request.jwt.claims', $1, true), set_config('realtime.topic', $2, true)", [JSON.stringify(claims), topic]);
    await client.query("SET LOCAL ROLE authenticated");
    return (await client.query("SELECT 1 FROM realtime.messages WHERE id = $1", [rows[0].id])).rowCount === 1;
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
}

type Listener = { socket: WebSocket; topic: string; joinRef: string; expiry: ReturnType<typeof setTimeout> };

/** Server Realtime tiruan. Berbicara protokol yang sama dengan pustaka resmi Supabase. */
export async function startFakeRealtime(pool: Pool) {
  const listeners = new Set<Listener>();
  const joins: { topic: string; ok: boolean }[] = [];
  const received: string[] = [];
  let tokensSeen = 0;

  const wss = new WebSocketServer({ port: REALTIME_PORT });
  await new Promise<void>((resolve, reject) => wss.once("listening", resolve).once("error", reject));

  const database = new Client({ connectionString: getTestDatabaseUrl() });
  await database.connect();
  await database.query("LISTEN realtime_tiruan");
  database.on("notification", ({ payload }) => {
    const message = JSON.parse(payload!) as { topic: string; event: string; payload: unknown; private: boolean };
    if (message.private) broadcast(message.topic, message.event, message.payload);
  });

  function broadcast(topic: string, event: string, payload: unknown) {
    for (const listener of listeners) {
      if (listener.topic === `realtime:${topic}`) {
        listener.socket.send(JSON.stringify([null, null, listener.topic, "broadcast", { type: "broadcast", event, payload }]));
      }
    }
  }

  const expire = (listener: () => Listener | undefined, claims: Claims) =>
    setTimeout(() => {
      const target = listener();
      if (!target) return;
      listeners.delete(target);
      target.socket.send(JSON.stringify([target.joinRef, null, target.topic, "phx_close", {}]));
    }, Math.max(0, claims.exp! * 1000 - Date.now()));

  wss.on("connection", (socket, request) => {
    if (new URL(request.url!, "http://x").searchParams.get("apikey") !== REALTIME_ENV.SUPABASE_PUBLISHABLE_KEY) return socket.close();
    const mine = (topic: string) => [...listeners].find((l) => l.socket === socket && l.topic === topic);
    socket.on("close", () => {
      for (const listener of listeners) {
        if (listener.socket !== socket) continue;
        clearTimeout(listener.expiry);
        listeners.delete(listener);
      }
    });
    socket.on("message", async (raw) => {
      const [joinRef, ref, topic, event, payload] = JSON.parse(String(raw)) as [string, string, string, string, Record<string, unknown>];
      const reply = (status: string, response: object = {}) => socket.send(JSON.stringify([joinRef, ref, topic, "phx_reply", { status, response }]));
      if (event === "heartbeat") return reply("ok");
      if (event === "phx_leave") {
        const old = mine(topic);
        if (old) { clearTimeout(old.expiry); listeners.delete(old); }
        return reply("ok");
      }
      if (event === "access_token") {
        tokensSeen++;
        const claims = readToken(String(payload.access_token));
        const old = mine(topic);
        if (old && claims) { clearTimeout(old.expiry); old.expiry = expire(() => mine(topic), claims); }
        return;
      }
      if (event !== "phx_join") { received.push(event); return; }
      const claims = readToken(String(payload.access_token ?? ""));
      const isPrivate = (payload.config as { private?: boolean } | undefined)?.private === true;
      const ok = isPrivate && claims !== null && (await canListen(pool, claims, topic.replace(/^realtime:/, "")));
      joins.push({ topic, ok });
      if (!ok) return reply("error", { reason: "Unauthorized" });
      listeners.add({ socket, topic, joinRef, expiry: expire(() => mine(topic), claims) });
      reply("ok", { postgres_changes: [] });
    });
  });

  return {
    joins, received, broadcast,
    listenerCount: () => listeners.size,
    tokensSeen: () => tokensSeen,
    /** Memutus jaringan tanpa berpamitan. */
    dropConnections: () => wss.clients.forEach((client) => client.terminate()),
    async stop() {
      wss.clients.forEach((client) => client.terminate());
      for (const listener of listeners) clearTimeout(listener.expiry);
      listeners.clear();
      await new Promise((resolve) => wss.close(resolve));
      await database.end();
    },
  };
}
export type FakeRealtime = Awaited<ReturnType<typeof startFakeRealtime>>;
