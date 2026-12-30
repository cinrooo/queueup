import { toCsv } from "@/lib/csv";
import { formatClock, SLOT_LABEL } from "@/lib/format";
import { wibDate } from "@/lib/rules/time";
import { summarize } from "@/lib/rules/report";
import { parseReportFilter } from "@/lib/validation/report";
import { SESSION_STATUS } from "@/components/queue/board";
import { requireActor } from "@/server/auth/actor";
import { getAuth } from "@/server/auth/auth";
import { AccessError } from "@/server/auth/errors";
import { getDb } from "@/server/db";
import { getSessionTallies } from "@/server/queries/report";
import { databaseNow } from "@/server/services/locks";

const round = (value: number | null) => (value === null ? null : Math.round(value * 10) / 10);
const percent = (value: number | null) => round(value === null ? null : value * 100);

const HEADER = [
  "Tanggal", "Sesi", "Mulai", "Selesai", "Dokter", "Ruangan", "Status sesi", "Kapasitas", "Terisi", "Nomor terbit", "Online", "Di loket",
  "Dilayani", "Tidak hadir", "Tidak hadir dikoreksi", "Batal oleh pasien", "Batal oleh klinik", "Masih berjalan",
  "Tingkat tidak hadir (%)", "Rata-rata tunggu (menit)", "Rata-rata konsultasi (menit)",
];

/** Satu baris per sesi, tanpa nama atau data pasien. Filternya sama dengan halaman laporan. */
export async function GET(request: Request) {
  const db = getDb();
  try {
    const actor = await requireActor({ auth: getAuth(), db }, request.headers);
    // Dokter punya izin melihat laporannya sendiri, tetapi berkas ini milik halaman admin.
    if (actor.role !== "ADMIN") throw new AccessError("FORBIDDEN");
    const params = Object.fromEntries(new URL(request.url).searchParams);
    const { filter, problem } = parseReportFilter(params, wibDate(await databaseNow(db)));
    if (problem) return new Response(problem, { status: 400 });
    const rows = await getSessionTallies(db, actor, filter);
    const body = toCsv([HEADER, ...rows.map((row) => {
      const total = summarize([row]);
      return [
        row.date, SLOT_LABEL[row.slot], formatClock(row.startsAt), formatClock(row.endsAt), row.doctorName, row.room, SESSION_STATUS[row.status],
        row.capacity, row.booked, row.numbers, row.online, row.walkIn, row.completed, row.noShow, row.corrected,
        row.cancelledByPatient, row.cancelledByClinic, row.active,
        percent(total.noShowRate), round(total.averageWait), round(total.averageConsult),
      ];
    })]);
    return new Response(body, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="laporan-queueup-${filter.from}-${filter.to}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof AccessError) return new Response("Tidak diizinkan.", { status: error.code === "FORBIDDEN" ? 403 : 401 });
    throw error;
  }
}
