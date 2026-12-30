import type { Metadata } from "next";
import { HoursForm, NamedList, ServiceList } from "@/components/admin/clinic-forms";
import { ManageHeader } from "@/components/admin/tabs";
import { Shell } from "@/components/shell";
import { requirePageRole } from "@/server/auth/page-guard";
import { getDb } from "@/server/db";
import { getClinicSetup } from "@/server/queries/admin";

export const metadata: Metadata = { title: "Data klinik" };

export default async function ClinicPage() {
  const actor = await requirePageRole("ADMIN");
  const setup = await getClinicSetup(getDb(), actor);
  return (
    <Shell actor={actor} current="/admin/dokter">
      <ManageHeader current="/admin/klinik" title="Data klinik">Jam buka dan layanan terlihat oleh pasien saat membuat reservasi.</ManageHeader>
      <div className="mt-6 grid items-start gap-x-8 gap-y-8 lg:grid-cols-2">
        <section aria-labelledby="jam"><h2 id="jam" className="mb-2 text-xl font-extrabold">Jam buka</h2><HoursForm hours={setup.hours} /></section>
        <section aria-labelledby="layanan"><h2 id="layanan" className="mb-2 text-xl font-extrabold">Layanan</h2><ServiceList items={setup.services} /></section>
        <section aria-labelledby="ruangan"><h2 id="ruangan" className="mb-2 text-xl font-extrabold">Ruangan</h2><NamedList kind="room" items={setup.rooms} /></section>
        <section aria-labelledby="spesialisasi"><h2 id="spesialisasi" className="mb-2 text-xl font-extrabold">Spesialisasi</h2><NamedList kind="specialization" items={setup.specializations} /></section>
      </div>
    </Shell>
  );
}
