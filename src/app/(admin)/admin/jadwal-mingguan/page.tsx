import type { Metadata } from "next";
import { NewSchedule, ScheduleTools } from "@/components/admin/schedule-forms";
import { ManageHeader } from "@/components/admin/tabs";
import { Shell } from "@/components/shell";
import { Notice } from "@/components/ui/notice";
import { DAY_NAMES, formatMinute, SLOT_LABEL } from "@/lib/format";
import { paperFor } from "@/lib/paper";
import { requirePageRole } from "@/server/auth/page-guard";
import { getDb } from "@/server/db";
import { getClinicSetup, listDoctors, listSchedules } from "@/server/queries/admin";

export const metadata: Metadata = { title: "Jadwal mingguan" };

export default async function WeeklySchedulePage() {
  const actor = await requirePageRole("ADMIN");
  const db = getDb();
  const [schedules, doctors, setup] = await Promise.all([listSchedules(db, actor), listDoctors(db, actor), getClinicSetup(db, actor)]);
  const rooms = setup.rooms.map(({ id, name }) => ({ value: id, label: name }));
  const active = doctors.filter((doctor) => doctor.isActive).map(({ id, name }) => ({ value: id, label: name }));
  const days = Map.groupBy(schedules, (row) => row.dayOfWeek);
  return (
    <Shell actor={actor} current="/admin/dokter">
      <ManageHeader current="/admin/jadwal-mingguan" title="Jadwal mingguan">
        Sesi 7 hari ke depan dibuat otomatis dari pola ini. Sesi yang sudah punya reservasi tidak pernah diubah atau dihapus dari sini.
      </ManageHeader>
      <div className="mt-5 max-w-4xl">
        {rooms.length === 0 || active.length === 0 ? <Notice>Tambahkan dokter dan ruangan dulu.</Notice> : <NewSchedule doctors={active} rooms={rooms} />}
        {schedules.length === 0 && <p className="mt-6 text-lg text-soft">Belum ada jadwal. Pasien belum bisa membuat reservasi.</p>}
        {DAY_NAMES.map((day, index) => {
          const rows = days.get(index + 1);
          return rows && (
            <section key={day} aria-labelledby={day} className="mt-6">
              <h2 id={day} className="mb-2 text-lg font-extrabold">{day}</h2>
              <ul className="space-y-px">
                {rows.map((row) => (
                  <li key={row.id} className="flex flex-wrap items-start gap-x-4 gap-y-3 bg-white px-4 py-3">
                    <span aria-hidden className={`grid size-11 place-content-center text-xl font-extrabold ${paperFor(row.letter)}`}>{row.letter}</span>
                    <div className="min-w-48 flex-1">
                      <p className="font-extrabold">{row.doctorName}{!row.doctorActive && <span className="font-normal text-soft"> (nonaktif)</span>}</p>
                      <p className="text-soft">{SLOT_LABEL[row.slot]}, {formatMinute(row.startMinute)} sampai {formatMinute(row.endMinute)} WIB, {row.room}, kuota {row.quota}</p>
                    </div>
                    <ScheduleTools row={row} rooms={rooms} />
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </Shell>
  );
}
