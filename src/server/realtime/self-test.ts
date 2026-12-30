import "server-only";
import { randomUUID } from "node:crypto";
import { RealtimeClient } from "@supabase/realtime-js";
import type { PrismaClient } from "@/generated/prisma/client";
import { parseRealtimeEnv } from "@/lib/env";
import { databaseNow } from "@/server/services/locks";
import { createRealtimeToken } from "./token";

const TIMEOUT = 15_000;

/**
 * Membuktikan jalur lengkap: database mengirim, Supabase memeriksa izin, dan pendengar menerima.
 * Memakai channel klinik yang tidak ada, jadi tidak ada layar yang terganggu dan tidak ada data
 * yang berubah. Juga memastikan token klinik lain ditolak.
 */
export async function listenOnce(db: PrismaClient): Promise<string> {
  const env = parseRealtimeEnv(process.env);
  if (!env) throw new Error("Variabel SUPABASE_ belum diisi.");
  const [mine, other] = [randomUUID(), randomUUID()];
  const now = await databaseNow(db);
  const url = `${env.SUPABASE_URL.replace(/^http/, "ws").replace(/\/$/, "")}/realtime/v1`;

  const open = (clinicId: string, tokenFor: string, onMessage: (payload: unknown) => void) =>
    new Promise<{ joined: boolean; close: () => void }>((resolve, reject) => {
      const { token } = createRealtimeToken(env.SUPABASE_JWT_KEY, { clinicId: tokenFor, now, demoExpiresAt: null });
      const client = new RealtimeClient(url, { params: { apikey: env.SUPABASE_PUBLISHABLE_KEY }, accessToken: async () => token });
      const close = () => void client.removeAllChannels().finally(() => client.disconnect());
      const timer = setTimeout(() => { close(); reject(new Error("Tidak ada jawaban dari server real-time. Periksa SUPABASE_URL dan kuncinya.")); }, TIMEOUT);
      void client.setAuth().then(() =>
        client.channel(`klinik:${clinicId}`, { config: { private: true } })
          .on("broadcast", { event: "berubah" }, ({ payload }) => onMessage(payload))
          .subscribe((state) => {
            if (state !== "SUBSCRIBED" && state !== "CHANNEL_ERROR") return;
            clearTimeout(timer);
            resolve({ joined: state === "SUBSCRIBED", close });
          }));
    });

  let received: (payload: unknown) => void = () => {};
  const message = new Promise<unknown>((resolve) => { received = resolve; });
  const listener = await open(mine, mine, received);
  try {
    if (!listener.joined) throw new Error("Token ditolak. Pastikan kunci dari npm run realtime:key sudah menjadi kunci aktif di Supabase.");
    const intruder = await open(mine, other, () => {});
    intruder.close();
    if (intruder.joined) throw new Error("Token klinik lain bisa masuk. Periksa kebijakan di realtime.messages.");
    const started = performance.now();
    await db.$executeRaw`SELECT realtime.send(jsonb_build_object('sessionId', ${mine}::text, 'version', 1), 'berubah', ${`klinik:${mine}`}, true)`;
    const payload = await Promise.race([message, new Promise<null>((resolve) => setTimeout(() => resolve(null), TIMEOUT))]);
    if ((payload as { sessionId?: string } | null)?.sessionId !== mine) throw new Error("Tersambung, tetapi sinyal dari database tidak sampai.");
    return `sinyal sampai dalam ${Math.round(performance.now() - started)} ms, dan token klinik lain ditolak`;
  } finally {
    listener.close();
  }
}
