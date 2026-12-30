import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { parseRealtimeEnv } from "@/lib/env";
import type { RealtimeAccess } from "@/lib/live-connection";
import { createRealtimeToken } from "./token";

/**
 * Yang dibutuhkan browser untuk mendengar sinyal satu klinik. Pemanggilnya sudah
 * memastikan pemintanya berhak atas klinik ini. null bila Supabase belum dipakai atau
 * demonya sudah berakhir.
 */
export async function getRealtimeAccess(db: PrismaClient, clinicId: string): Promise<RealtimeAccess | null> {
  const env = parseRealtimeEnv(process.env);
  if (!env) return null;
  const [clinic] = await db.$queryRaw<{ now: Date; demoExpiresAt: Date | null }[]>`
    SELECT clock_timestamp() AS now, demo_expires_at AS "demoExpiresAt" FROM clinics
    WHERE id = ${clinicId}::uuid AND coalesce(demo_expires_at > clock_timestamp(), true)`;
  if (!clinic) return null;
  const { token, expiresAt } = createRealtimeToken(env.SUPABASE_JWT_KEY, { clinicId, ...clinic });
  return {
    url: `${env.SUPABASE_URL.replace(/^http/, "ws").replace(/\/$/, "")}/realtime/v1`,
    key: env.SUPABASE_PUBLISHABLE_KEY,
    topic: `klinik:${clinicId}`,
    token,
    expiresIn: expiresAt - clinic.now.getTime(),
  };
}

const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

/** 204 berarti real-time memang tidak tersedia, dan layar cukup memakai pengecekan berkala. */
export const realtimeResponse = (access: RealtimeAccess | null) =>
  access ? Response.json(access, { headers }) : new Response(null, { status: 204, headers });
