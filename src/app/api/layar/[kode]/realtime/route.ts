import { clientIp } from "@/lib/client-ip";
import { getDb } from "@/server/db";
import { findTvClinic } from "@/server/queries/tv";
import { getRealtimeAccess, realtimeResponse } from "@/server/realtime/access";

/** Token hanya-dengar untuk layar TV. */
export async function GET(request: Request, { params }: RouteContext<"/api/layar/[kode]/realtime">) {
  const { kode } = await params;
  const clinic = await findTvClinic(getDb(), kode, clientIp(request.headers));
  if (clinic === "LIMITED") return Response.json({ code: "RATE_LIMITED" }, { status: 429 });
  if (clinic === "NOT_FOUND") return Response.json({ code: "NOT_FOUND" }, { status: 404 });
  return realtimeResponse(await getRealtimeAccess(getDb(), clinic.id));
}
