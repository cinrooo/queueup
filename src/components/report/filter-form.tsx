import Link from "next/link";
import { SLOT_LABEL } from "@/lib/format";
import type { ReportFilter } from "@/lib/validation/report";
import { Button, buttonClass } from "../ui/button";
import { inputClass } from "../ui/field";

export const filterParams = (filter: ReportFilter) => ({ dari: filter.from, sampai: filter.to, dokter: filter.doctorId, sesi: filter.slot });

/** Formulir GET biasa, jadi alamatnya bisa disimpan dan dibagikan, dan tetap jalan tanpa JavaScript. */
export function FilterForm({ path, filter, doctors }: { path: string; filter: ReportFilter; doctors: { id: string; name: string }[] | null }) {
  return (
    <form action={path} className="mt-5 flex flex-wrap items-end gap-3">
      <label className="block w-44"><span className="mb-1 block font-semibold">Dari tanggal</span><input type="date" name="dari" defaultValue={filter.from} required className={inputClass} /></label>
      <label className="block w-44"><span className="mb-1 block font-semibold">Sampai tanggal</span><input type="date" name="sampai" defaultValue={filter.to} required className={inputClass} /></label>
      {doctors && (
        <label className="block min-w-44 flex-1 sm:max-w-64">
          <span className="mb-1 block font-semibold">Dokter</span>
          <select name="dokter" defaultValue={filter.doctorId ?? ""} className={inputClass}>
            <option value="">Semua dokter</option>
            {doctors.map((doctor) => <option key={doctor.id} value={doctor.id}>{doctor.name}</option>)}
          </select>
        </label>
      )}
      <label className="block w-36">
        <span className="mb-1 block font-semibold">Sesi</span>
        <select name="sesi" defaultValue={filter.slot ?? ""} className={inputClass}>
          <option value="">Semua</option>
          {Object.entries(SLOT_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <Button type="submit">Tampilkan</Button>
      <Link href={path} className={buttonClass("quiet")}>Atur ulang</Link>
    </form>
  );
}
