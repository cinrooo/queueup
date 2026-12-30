import { clientIp } from "@/lib/client-ip";
import { getDb } from "@/server/db";
import { getTvData } from "@/server/queries/tv";

export async function GET(request: Request, { params }: RouteContext<"/api/layar/[kode]">) {
  const { kode } = await params;
  const data = await getTvData(getDb(), kode, clientIp(request.headers));
  const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
  if (data === "LIMITED") return Response.json({ code: "RATE_LIMITED" }, { status: 429, headers });
  if (data === "NOT_FOUND") return Response.json({ code: "NOT_FOUND" }, { status: 404, headers });
  return Response.json(data, { headers });
}
