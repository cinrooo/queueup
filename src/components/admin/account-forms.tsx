"use client";

import { ROLE_LABEL } from "@/lib/roles";
import { PASSWORD_MIN } from "@/lib/validation/login";
import { addStaff, replacePassword, switchAccount, switchStaffRole } from "@/server/actions/admin";
import type { AccountRow } from "@/server/queries/admin";
import { ConfirmButton, Input, OpenForm, Select } from "./form";

const DESK = (["RECEPTIONIST", "ADMIN"] as const).map((value) => ({ value, label: ROLE_LABEL[value] }));

export function NewStaff() {
  return (
    <OpenForm open="Tambah staf" title="Akun baru untuk resepsionis atau admin. Dokter ditambahkan dari halaman Dokter." submit="Buat akun" success="Akun dibuat." save={addStaff} variant="primary">
      <Input label="Nama" name="name" required maxLength={80} autoFocus />
      <Select label="Peran" name="role" options={DESK} />
      <Input label="Jabatan" name="position" required maxLength={60} defaultValue="Resepsionis" />
      <Input label="Email untuk masuk" name="email" type="email" required maxLength={254} autoComplete="off" />
      <Input label="Kata sandi awal" name="password" type="password" required minLength={PASSWORD_MIN} autoComplete="new-password" hint={`Minimal ${PASSWORD_MIN} karakter.`} />
    </OpenForm>
  );
}

export function AccountTools({ account }: { account: AccountRow }) {
  const { id: userId, name, role, isActive } = account;
  const other = role === "ADMIN" ? "RECEPTIONIST" : "ADMIN";
  return (
    <div className="flex flex-wrap items-start gap-2">
      {(role === "ADMIN" || role === "RECEPTIONIST") && isActive && (
        <ConfirmButton
          open={`Jadikan ${ROLE_LABEL[other].toLowerCase()}`} label={`Jadikan ${ROLE_LABEL[other].toLowerCase()}: ${name}`} submit="Ya, ganti peran" success="Peran diganti."
          question={other === "ADMIN" ? `${name} akan bisa mengatur seluruh klinik dan membaca laporan.` : `${name} tidak lagi bisa mengatur klinik.`}
          save={switchStaffRole} input={{ userId, role: other }}
        />
      )}
      <OpenForm
        open="Ganti kata sandi" label={`Ganti kata sandi ${name}`} submit="Ganti kata sandi" success="Kata sandi diganti." save={replacePassword} fixed={{ userId }}
        title={`Kata sandi baru untuk ${name}. Semua perangkat yang sedang masuk akan keluar.`}
      >
        <Input label="Kata sandi baru" name="password" type="password" required minLength={PASSWORD_MIN} autoComplete="new-password" hint={`Minimal ${PASSWORD_MIN} karakter.`} autoFocus />
      </OpenForm>
      {role !== "DOCTOR" && (isActive ? (
        <ConfirmButton
          open="Nonaktifkan" label={`Nonaktifkan ${name}`} variant="danger" submit="Ya, nonaktifkan" success="Akun dinonaktifkan."
          question={`${name} langsung keluar dan tidak bisa masuk lagi. Riwayatnya tetap tersimpan.`} save={switchAccount} input={{ userId, active: false }}
        />
      ) : (
        <ConfirmButton open="Aktifkan lagi" label={`Aktifkan lagi ${name}`} submit="Ya, aktifkan" success="Akun aktif lagi." question={`${name} bisa masuk lagi.`} save={switchAccount} input={{ userId, active: true }} />
      ))}
    </div>
  );
}
