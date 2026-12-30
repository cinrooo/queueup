import type { Metadata } from "next";
import { FilterForm } from "@/components/report/filter-form";
import { ReportView } from "@/components/report/report-view";
import { Shell } from "@/components/shell";
import { Notice } from "@/components/ui/notice";
import { wibDate } from "@/lib/rules/time";
import { parseReportFilter } from "@/lib/validation/report";
import { requirePageRole } from "@/server/auth/page-guard";
import { getDb } from "@/server/db";
import { getSessionTallies } from "@/server/queries/report";
import { databaseNow } from "@/server/services/locks";

export const metadata: Metadata = { title: "Ringkasan" };

export default async function DoctorSummaryPage({ searchParams }: PageProps<"/dokter/ringkasan">) {
  const actor = await requirePageRole("DOCTOR");
  const db = getDb();
  const { filter, problem } = parseReportFilter(await searchParams, wibDate(await databaseNow(db)));
  const rows = await getSessionTallies(db, actor, filter);
  return (
    <Shell actor={actor} current="/dokter/ringkasan">
      <h1 className="text-3xl font-extrabold tracking-tight">Ringkasan sesi saya</h1>
      <FilterForm path="/dokter/ringkasan" filter={filter} doctors={null} />
      {problem && <div className="mt-4"><Notice tone="problem">{problem} Laporan 30 hari terakhir ditampilkan.</Notice></div>}
      <ReportView rows={rows} filter={filter} showDoctors={false} />
    </Shell>
  );
}
