import { createHash, timingSafeEqual } from "node:crypto";
import { getDb } from "@/server/db";
import { runDailyJobs } from "@/server/services/daily";

const hash = (value: string) => createHash("sha256").update(value).digest();

/** Dipanggil Vercel Cron, yang mengirim CRON_SECRET sebagai bearer token. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const given = request.headers.get("authorization") ?? "";
  // Tanpa rahasia yang cukup panjang, jalur ini tertutup untuk semua orang.
  if (!secret || secret.length < 16 || !timingSafeEqual(hash(given), hash(`Bearer ${secret}`))) {
    return Response.json({ code: "NOT_FOUND" }, { status: 404 });
  }
  return Response.json(await runDailyJobs(getDb()));
}
