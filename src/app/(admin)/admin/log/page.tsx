import type { Metadata } from "next";
import { Pager, readPage } from "@/components/admin/pager";
import { ManageHeader } from "@/components/admin/tabs";
import { Shell } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { ACTIVITY_GROUPS, ACTIVITY_LABEL } from "@/lib/activity-labels";
import { formatClock, formatShortDay } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/roles";
import { wibDate } from "@/lib/rules/time";
import { parseReportFilter } from "@/lib/validation/report";
import { requirePageRole } from "@/server/auth/page-guard";
import { getDb } from "@/server/db";
import { listActivity, PAGE_SIZE } from "@/server/queries/admin";
import { databaseNow } from "@/server/services/locks";

export const metadata: Metadata = { title: "Catatan aktivitas" };

export default async function ActivityPage({ searchParams }: PageProps<"/admin/log">) {
  const actor = await requirePageRole("ADMIN");
  const params = await searchParams;
  const db = getDb();
  const { filter, problem } = parseReportFilter({ dari: params.dari, sampai: params.sampai }, wibDate(await databaseNow(db)));
  const group = ACTIVITY_GROUPS.find((item) => item.value === params.jenis)?.value ?? null;
  const page = readPage(params.halaman);
  const { total, rows } = await listActivity(db, actor, { from: filter.from, to: filter.to, group, page });
  return (
    <Shell actor={actor} current="/admin/dokter">
      <ManageHeader current="/admin/log" title="Catatan aktivitas">Siapa melakukan apa, dan kapan. Catatan ini tidak bisa diubah atau dihapus.</ManageHeader>
      <form action="/admin/log" className="mt-5 flex flex-wrap items-end gap-3">
        <label className="block w-44"><span className="mb-1 block font-semibold">Dari tanggal</span><input type="date" name="dari" defaultValue={filter.from} required className={inputClass} /></label>
        <label className="block w-44"><span className="mb-1 block font-semibold">Sampai tanggal</span><input type="date" name="sampai" defaultValue={filter.to} required className={inputClass} /></label>
        <label className="block w-48">
          <span className="mb-1 block font-semibold">Jenis</span>
          <select name="jenis" defaultValue={group ?? ""} className={inputClass}>
            <option value="">Semua</option>
            {ACTIVITY_GROUPS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        <Button type="submit">Tampilkan</Button>
      </form>
      {problem && <div className="mt-4"><Notice tone="problem">{problem} Catatan 30 hari terakhir ditampilkan.</Notice></div>}
      <p className="mt-4 text-soft">{total} catatan.</p>
      <ul className="mt-2 max-w-4xl divide-y divide-line bg-white">
        {rows.map((row) => (
          <li key={row.id} className="grid gap-x-5 gap-y-0.5 px-4 py-3 sm:grid-cols-[10rem_1fr]">
            <p className="text-soft">{formatShortDay(row.createdAt)}, {formatClock(row.createdAt)}</p>
            <div>
              <p><strong>{ACTIVITY_LABEL[row.action] ?? row.action}</strong>{row.subject && `: ${row.subject}`}</p>
              <p className="text-soft">Oleh {row.actorName ? `${row.actorName} (${row.actorRole ? ROLE_LABEL[row.actorRole] : "staf"})` : "sistem"}</p>
              {row.reason && <p>Alasan: {row.reason}</p>}
            </div>
          </li>
        ))}
      </ul>
      <Pager path="/admin/log" params={{ dari: filter.from, sampai: filter.to, jenis: group }} page={page} total={total} size={PAGE_SIZE} />
    </Shell>
  );
}
