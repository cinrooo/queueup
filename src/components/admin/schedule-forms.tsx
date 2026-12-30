"use client";

import { DAY_NAMES, formatMinute, SLOT_LABEL } from "@/lib/format";
import { addSchedule, editSchedule, removeSchedule } from "@/server/actions/admin";
import type { ScheduleRow } from "@/server/queries/admin";
import { ConfirmButton, Input, OpenForm, Select } from "./form";

type Option = { value: string; label: string };

function TimeFields({ row, rooms }: { row?: ScheduleRow; rooms: Option[] }) {
  return (
    <>
      <Select label="Ruangan" name="roomId" options={rooms} empty="Pilih" defaultValue={row?.roomId ?? ""} required />
      <Input label="Mulai (WIB)" name="startMinute" type="time" defaultValue={row ? formatMinute(row.startMinute, ":") : "08:00"} required />
      <Input label="Selesai (WIB)" name="endMinute" type="time" defaultValue={row ? formatMinute(row.endMinute, ":") : "11:00"} required />
      <Input label="Kuota" name="quota" type="number" min={1} max={200} defaultValue={row?.quota ?? 12} required />
    </>
  );
}

export function NewSchedule({ doctors, rooms }: { doctors: Option[]; rooms: Option[] }) {
  return (
    <OpenForm open="Tambah jadwal" title="Jadwal mingguan baru" submit="Simpan jadwal" success="Jadwal ditambahkan, dan sesi 7 hari ke depan sudah dibuat." save={addSchedule} variant="primary">
      <Select label="Dokter" name="doctorId" options={doctors} empty="Pilih" defaultValue="" required autoFocus />
      <Select label="Hari" name="dayOfWeek" options={DAY_NAMES.map((label, index) => ({ value: String(index + 1), label }))} />
      <Select label="Sesi" name="slot" options={Object.entries(SLOT_LABEL).map(([value, label]) => ({ value, label }))} />
      <TimeFields rooms={rooms} />
    </OpenForm>
  );
}

export function ScheduleTools({ row, rooms }: { row: ScheduleRow; rooms: Option[] }) {
  const name = `${row.doctorName}, ${DAY_NAMES[row.dayOfWeek - 1]} ${SLOT_LABEL[row.slot].toLowerCase()}`;
  return (
    <div className="flex flex-wrap items-start gap-2">
      <OpenForm
        open="Ubah" label={`Ubah jadwal ${name}`} submit="Simpan perubahan" success="Tersimpan." save={editSchedule} fixed={{ scheduleId: row.id }}
        title={`${name}. Hanya sesi yang belum punya reservasi yang ikut berubah.`}
      >
        <TimeFields row={row} rooms={rooms} />
      </OpenForm>
      <ConfirmButton
        open="Hapus" label={`Hapus jadwal ${name}`} variant="danger" submit="Ya, hapus jadwal" success="Jadwal dihapus." save={removeSchedule} input={{ scheduleId: row.id }}
        question={`Hapus jadwal ${name}? Sesi mendatang yang belum punya reservasi ikut dihapus.`}
      />
    </div>
  );
}
