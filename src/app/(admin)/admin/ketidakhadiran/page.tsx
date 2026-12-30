import type { Metadata } from "next";
import { Pager, readPage } from "@/components/admin/pager";
import { CorrectStrike } from "@/components/admin/strike-form";
import { ManageHeader } from "@/components/admin/tabs";
import { Shell } from "@/components/shell";
import { formatDay, formatShortDay } from "@/lib/format";
import { requirePageRole } from "@/server/auth/page-guard";
import { getDb } from "@/server/db";
import { listStrikes, PAGE_SIZE } from "@/server/queries/admin";

export const metadata: Metadata = { title: "Ketidakhadiran" };

export default async function StrikesPage({ searchParams }: PageProps<"/admin/ketidakhadiran">) {
  const actor = await requirePageRole("ADMIN");
  const page = readPage((await searchParams).halaman);
  const { total, rows } = await listStrikes(getDb(), actor, { page });
  return (
    <Shell actor={actor} current="/admin/dokter">
      <ManageHeader current="/admin/ketidakhadiran" title="Ketidakhadiran">
        Reservasi online yang tidak dihadiri dalam 60 hari terakhir. Tiga kali dalam 30 hari menutup reservasi online pasien selama 14 hari. Bila catatannya keliru, koreksi di sini.
      </ManageHeader>
      <div className="mt-5 max-w-4xl">
        {rows.length === 0 ? <p className="text-lg text-soft">Tidak ada ketidakhadiran.</p> : (
          <ul className="space-y-px">
            {rows.map((row) => (
              <li key={row.recordId} className="flex flex-wrap items-start justify-between gap-3 bg-white px-4 py-3">
                <div className="min-w-56 flex-1">
                  <p className="font-semibold">{row.patientName}, {row.number}</p>
                  <p className="text-soft">{row.doctorName}, {formatShortDay(row.startsAt)}</p>
                  {row.triggeredBlock && !row.voidedAt && row.blockedUntil && <p className="mt-1 font-semibold text-danger">Memicu blokir sampai {formatDay(row.blockedUntil)}</p>}
                  {row.voidedAt && <p className="mt-1">Dikoreksi {formatShortDay(row.voidedAt)}: {row.reason}</p>}
                </div>
                {!row.voidedAt && <CorrectStrike recordId={row.recordId} name={`${row.patientName}, ${row.number}`} />}
              </li>
            ))}
          </ul>
        )}
        <Pager path="/admin/ketidakhadiran" params={{}} page={page} total={total} size={PAGE_SIZE} />
      </div>
    </Shell>
  );
}
