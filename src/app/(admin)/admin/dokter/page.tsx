import type { Metadata } from "next";
import { DoctorTools, NewDoctor } from "@/components/admin/doctor-forms";
import { ManageHeader } from "@/components/admin/tabs";
import { DoctorPhoto } from "@/components/doctor-photo";
import { Shell } from "@/components/shell";
import { Notice } from "@/components/ui/notice";
import { requirePageRole } from "@/server/auth/page-guard";
import { getDb } from "@/server/db";
import { getClinicSetup, listDoctors } from "@/server/queries/admin";

export const metadata: Metadata = { title: "Dokter" };

export default async function DoctorsPage() {
  const actor = await requirePageRole("ADMIN");
  const db = getDb();
  const [doctors, setup] = await Promise.all([listDoctors(db, actor), getClinicSetup(db, actor)]);
  const specializations = setup.specializations.map(({ id, name }) => ({ value: id, label: name }));
  return (
    <Shell actor={actor} current="/admin/dokter">
      <ManageHeader current="/admin/dokter" title="Dokter">Dokter yang sudah punya riwayat dinonaktifkan, bukan dihapus.</ManageHeader>
      <div className="mt-5 max-w-4xl">
        {setup.isDemo ? <Notice>Di demo, data dokter bisa diubah, tetapi akun tidak bisa ditambah atau dinonaktifkan.</Notice>
          : specializations.length === 0 ? <Notice>Isi spesialisasi dulu di halaman Data klinik, baru tambahkan dokter.</Notice>
            : <NewDoctor specializations={specializations} />}
        <ul className="mt-5 space-y-px">
          {doctors.map((doctor) => (
            <li key={doctor.id} className="space-y-3 bg-white px-4 py-4">
              <div className="flex items-center gap-4">
                <DoctorPhoto photo={doctor.photo} letter={doctor.letter} size="large" />
                <div className="min-w-0">
                  <p className="text-lg leading-tight font-extrabold">{doctor.name}{!doctor.isActive && <span className="font-normal text-soft"> (nonaktif)</span>}</p>
                  <p>{doctor.specialization}, huruf {doctor.letter}, {doctor.consultMinutes} menit per pasien</p>
                  {!setup.isDemo && <p className="break-all text-soft">{doctor.email}</p>}
                </div>
              </div>
              <DoctorTools doctor={doctor} specializations={specializations} isDemo={setup.isDemo} />
            </li>
          ))}
        </ul>
      </div>
    </Shell>
  );
}
