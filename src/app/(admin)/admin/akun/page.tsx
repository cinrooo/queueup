import type { Metadata } from "next";
import { z } from "zod";
import { AccountTools, NewStaff } from "@/components/admin/account-forms";
import { Pager, readPage } from "@/components/admin/pager";
import { ManageHeader } from "@/components/admin/tabs";
import { Shell } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { ROLE_LABEL } from "@/lib/roles";
import { requirePageRole } from "@/server/auth/page-guard";
import { getDb } from "@/server/db";
import { getClinicSetup, listAccounts, PAGE_SIZE } from "@/server/queries/admin";

export const metadata: Metadata = { title: "Akun" };

const roleParam = z.enum(["PATIENT", "DOCTOR", "RECEPTIONIST", "ADMIN"]).nullable().catch(null);
const searchParam = z.string().max(80).catch("");

export default async function AccountsPage({ searchParams }: PageProps<"/admin/akun">) {
  const actor = await requirePageRole("ADMIN");
  const params = await searchParams;
  const [search, role, page] = [searchParam.parse(params.cari), roleParam.parse(params.peran || null), readPage(params.halaman)];
  const db = getDb();
  const [{ total, rows }, { isDemo }] = await Promise.all([listAccounts(db, actor, { search, role, page }), getClinicSetup(db, actor)]);
  return (
    <Shell actor={actor} current="/admin/dokter">
      <ManageHeader current="/admin/akun" title="Akun">Semua orang yang bisa masuk ke klinik ini.</ManageHeader>
      <div className="mt-5 max-w-4xl">
        {isDemo ? <Notice>Pengelolaan akun dimatikan di demo.</Notice> : <NewStaff />}
        <form action="/admin/akun" className="mt-5 flex flex-wrap items-end gap-3">
          <label className="block min-w-52 flex-1"><span className="mb-1 block font-semibold">Cari nama atau email</span><input name="cari" type="search" defaultValue={search} maxLength={80} className={inputClass} /></label>
          <label className="block w-44">
            <span className="mb-1 block font-semibold">Peran</span>
            <select name="peran" defaultValue={role ?? ""} className={inputClass}>
              <option value="">Semua</option>
              {Object.entries(ROLE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <Button type="submit" variant="quiet">Cari</Button>
        </form>
        <p className="mt-4 text-soft">{total} akun ditemukan.</p>
        <ul className="mt-2 space-y-px">
          {rows.map((account) => (
            <li key={account.id} className="flex flex-wrap items-start justify-between gap-3 bg-white px-4 py-3">
              <div className="min-w-0">
                <p className="font-semibold">{account.name}{!account.isActive && <span className="font-normal text-soft"> (nonaktif)</span>}</p>
                <p className="break-all text-soft">{ROLE_LABEL[account.role]}{account.position && account.position !== ROLE_LABEL[account.role] && `, ${account.position}`}{!isDemo && `, ${account.email}`}</p>
              </div>
              {!isDemo && <AccountTools account={account} />}
            </li>
          ))}
        </ul>
        <Pager path="/admin/akun" params={{ cari: search, peran: role }} page={page} total={total} size={PAGE_SIZE} />
      </div>
    </Shell>
  );
}
