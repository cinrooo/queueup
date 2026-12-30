"use client";

import Image from "next/image";
import { useState } from "react";
import { DOCTOR_PHOTOS } from "@/lib/photos";
import { PASSWORD_MIN } from "@/lib/validation/login";
import { addDoctor, editDoctor, switchDoctor } from "@/server/actions/admin";
import type { AdminDoctor } from "@/server/queries/admin";
import { ConfirmButton, Input, OpenForm, Select } from "./form";

type Option = { value: string; label: string };

function PhotoPicker({ initial }: { initial: string | null }) {
  const [photo, setPhoto] = useState(initial ?? "");
  const options = [{ value: "", label: "Tanpa foto" }, ...DOCTOR_PHOTOS];
  return (
    <fieldset className="sm:col-span-2 lg:col-span-3">
      <legend className="mb-2 font-semibold">Foto</legend>
      <div className="flex flex-wrap gap-3">
        {options.map((option) => (
          <label key={option.value} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-ink/40 p-2 pr-4 has-checked:border-ink has-checked:ring-2 has-checked:ring-ink">
            <input type="radio" name="photo" value={option.value} checked={photo === option.value} onChange={() => setPhoto(option.value)} className="ml-1 size-5 accent-ink" />
            {option.value && <Image src={option.value} alt="" width={56} height={56} unoptimized className="size-14 rounded-md object-cover" />}
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function ProfileFields({ doctor, specializations }: { doctor?: AdminDoctor; specializations: Option[] }) {
  return (
    <>
      <Input label="Nama dan gelar" name="name" defaultValue={doctor?.name} required maxLength={80} autoFocus />
      <Select label="Spesialisasi" name="specializationId" options={specializations} empty="Pilih" defaultValue={doctor?.specializationId ?? ""} required />
      <Input label="Huruf antrean" name="queueLetter" defaultValue={doctor?.letter} required maxLength={1} hint="Satu huruf, tidak bisa diganti setelah nomor pertama terbit." />
      <Input label="Lama konsultasi (menit)" name="consultMinutes" type="number" min={5} max={120} defaultValue={doctor?.consultMinutes ?? 15} required hint="Dipakai untuk perkiraan sebelum ada cukup riwayat." />
      <PhotoPicker initial={doctor?.photo ?? null} />
    </>
  );
}

export function NewDoctor({ specializations }: { specializations: Option[] }) {
  return (
    <OpenForm open="Tambah dokter" title="Dokter baru sekaligus mendapat akun untuk masuk." submit="Simpan dokter" success="Dokter ditambahkan. Lanjutkan dengan mengatur jadwal mingguannya." save={addDoctor} variant="primary">
      <ProfileFields specializations={specializations} />
      <Input label="Email untuk masuk" name="email" type="email" required maxLength={254} autoComplete="off" />
      <Input label="Kata sandi awal" name="password" type="password" required minLength={PASSWORD_MIN} autoComplete="new-password" hint={`Minimal ${PASSWORD_MIN} karakter.`} />
    </OpenForm>
  );
}

export function DoctorTools({ doctor, specializations, isDemo }: { doctor: AdminDoctor; specializations: Option[]; isDemo: boolean }) {
  return (
    <div className="flex flex-wrap items-start gap-2">
      <OpenForm open="Ubah" label={`Ubah ${doctor.name}`} title={`Ubah data ${doctor.name}`} submit="Simpan perubahan" success="Tersimpan." save={editDoctor} fixed={{ doctorId: doctor.id }}>
        <ProfileFields doctor={doctor} specializations={specializations} />
      </OpenForm>
      {!isDemo && (doctor.isActive ? (
        <ConfirmButton
          open="Nonaktifkan" label={`Nonaktifkan ${doctor.name}`} variant="danger" submit="Ya, nonaktifkan" success="Dokter dinonaktifkan."
          question="Dokter ini tidak bisa masuk lagi, dan sesi mendatangnya yang masih kosong dihapus. Riwayatnya tetap tersimpan."
          save={switchDoctor} input={{ doctorId: doctor.id, active: false }}
        />
      ) : (
        <ConfirmButton
          open="Aktifkan lagi" label={`Aktifkan lagi ${doctor.name}`} submit="Ya, aktifkan" success="Dokter aktif lagi."
          question="Dokter ini bisa masuk lagi, dan sesinya dibuat lagi dari jadwal mingguan." save={switchDoctor} input={{ doctorId: doctor.id, active: true }}
        />
      ))}
    </div>
  );
}
