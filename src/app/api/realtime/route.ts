import { requireActor } from "@/server/auth/actor";
import { getAuth } from "@/server/auth/auth";
import { AccessError } from "@/server/auth/errors";
import { getDb } from "@/server/db";
import { getRealtimeAccess, realtimeResponse } from "@/server/realtime/access";

/** Token untuk pengguna yang sudah masuk. Kliniknya dari sesi login, bukan dari permintaan. */
export async function GET(request: Request) {
  try {
    const actor = await requireActor({ auth: getAuth(), db: getDb() }, request.headers);
    return realtimeResponse(await getRealtimeAccess(getDb(), actor.clinicId));
  } catch (error) {
    if (error instanceof AccessError) return Response.json({ code: error.code }, { status: 401, headers: { "Cache-Control": "no-store" } });
    throw error;
  }
}
