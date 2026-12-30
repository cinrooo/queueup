import type { Metadata } from "next";
import { FilterForm, filterParams } from "@/components/report/filter-form";
import { ReportView } from "@/components/report/report-view";
import { Shell } from "@/components/shell";
import { buttonClass } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { wibDate } from "@/lib/rules/time";
import { parseReportFilter } from "@/lib/validation/report";
import { requirePageRole } from "@/server/auth/page-guard";
import { getDb } from "@/server/db";
import { listDoctors } from "@/server/queries/admin";
import { getSessionTallies } from "@/server/queries/report";
import { databaseNow } from "@/server/services/locks";

export const metadata: Metadata = { title: "Laporan" };

export default async function ReportPage({ searchParams }: PageProps<"/admin/laporan">) {
  const actor = await requirePageRole("ADMIN");
  const db = getDb();
  const { filter, problem } = parseReportFilter(await searchParams, wibDate(await databaseNow(db)));
  const [rows, doctors] = await Promise.all([getSessionTallies(db, actor, filter), listDoctors(db, actor)]);
  const query = new URLSearchParams(Object.entries(filterParams(filter)).flatMap(([key, value]) => (value ? [[key, value]] : [])));
  return (
    <Shell actor={actor} current="/admin/laporan">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-extrabold tracking-tight">Laporan operasional</h1>
        {/* Bukan Link, karena ini unduhan berkas dan tidak boleh diambil lebih awal. */}
        <a href={`/admin/laporan/unduh?${query}`} download className={buttonClass("quiet")}>Unduh CSV</a>
      </div>
      <FilterForm path="/admin/laporan" filter={filter} doctors={doctors} />
      {problem && <div className="mt-4"><Notice tone="problem">{problem} Laporan 30 hari terakhir ditampilkan.</Notice></div>}
      <ReportView rows={rows} filter={filter} showDoctors />
    </Shell>
  );
}
