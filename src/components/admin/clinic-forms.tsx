"use client";

import { useState } from "react";
import { DAY_NAMES, formatMinute } from "@/lib/format";
import { putHours, putNamed, putService, removeNamed } from "@/server/actions/admin";
import { Button } from "../ui/button";
import { inputClass } from "../ui/field";
import { Notice } from "../ui/notice";
import { ConfirmButton, Input, OpenForm, useSave } from "./form";

type Named = { id: string; name: string };
const NOUN = { room: "ruangan", specialization: "spesialisasi" } as const;

export function NamedList({ kind, items }: { kind: keyof typeof NOUN; items: Named[] }) {
  const noun = NOUN[kind];
  return (
    <div className="space-y-px">
      {items.map((item) => (
        <div key={item.id} className="flex flex-wrap items-start justify-between gap-2 bg-white px-4 py-3">
          <p className="py-2 font-semibold">{item.name}</p>
          <div className="flex flex-wrap items-start gap-2">
            <OpenForm open="Ubah" label={`Ubah ${noun} ${item.name}`} title={`Ubah nama ${noun}`} submit="Simpan nama" success="Tersimpan." save={putNamed} fixed={{ kind, id: item.id }}>
              <Input label="Nama" name="name" defaultValue={item.name} required maxLength={60} autoFocus />
            </OpenForm>
            <ConfirmButton open="Hapus" label={`Hapus ${noun} ${item.name}`} question={`Hapus ${noun} ${item.name}?`} submit="Ya, hapus" success="Terhapus." save={removeNamed} input={{ kind, id: item.id }} variant="danger" />
          </div>
        </div>
      ))}
      <div className="pt-3">
        <OpenForm open={`Tambah ${noun}`} title={`${noun[0]!.toUpperCase()}${noun.slice(1)} baru`} submit="Simpan" success="Ditambahkan." save={putNamed} fixed={{ kind, id: null }}>
          <Input label="Nama" name="name" required maxLength={60} autoFocus />
        </OpenForm>
      </div>
    </div>
  );
}

type Service = Named & { description: string | null; isActive: boolean };

const ServiceFields = ({ service }: { service?: Service }) => (
  <>
    <Input label="Nama layanan" name="name" defaultValue={service?.name} required maxLength={80} autoFocus />
    <Input label="Keterangan singkat" name="description" defaultValue={service?.description ?? ""} maxLength={200} />
  </>
);

export function ServiceList({ items }: { items: Service[] }) {
  return (
    <div className="space-y-px">
      {items.map((service) => (
        <div key={service.id} className="flex flex-wrap items-start justify-between gap-2 bg-white px-4 py-3">
          <div className="min-w-48 flex-1 py-1">
            <p className="font-semibold">{service.name}{!service.isActive && <span className="font-normal text-soft"> (tidak ditampilkan)</span>}</p>
            {service.description && <p className="text-soft">{service.description}</p>}
          </div>
          <div className="flex flex-wrap items-start gap-2">
            <OpenForm open="Ubah" label={`Ubah layanan ${service.name}`} title="Ubah layanan" submit="Simpan layanan" success="Tersimpan." save={putService} fixed={{ id: service.id, isActive: service.isActive }}>
              <ServiceFields service={service} />
            </OpenForm>
            <ConfirmButton
              open={service.isActive ? "Sembunyikan" : "Tampilkan"} label={`${service.isActive ? "Sembunyikan" : "Tampilkan"} layanan ${service.name}`}
              question={service.isActive ? "Pasien tidak akan melihat layanan ini lagi." : "Layanan ini akan terlihat oleh pasien."}
              submit={service.isActive ? "Ya, sembunyikan" : "Ya, tampilkan"} success="Tersimpan." save={putService}
              input={{ id: service.id, name: service.name, description: service.description ?? "", isActive: !service.isActive }}
            />
          </div>
        </div>
      ))}
      <div className="pt-3">
        <OpenForm open="Tambah layanan" title="Layanan baru" submit="Simpan" success="Ditambahkan." save={putService} fixed={{ id: null, isActive: true }}>
          <ServiceFields />
        </OpenForm>
      </div>
    </div>
  );
}

type Hour = { dayOfWeek: number; openMinute: number; closeMinute: number };

export function HoursForm({ hours }: { hours: Hour[] }) {
  const { message, pending, run } = useSave();
  const [open, setOpen] = useState(() => new Set(hours.map((hour) => hour.dayOfWeek)));
  return (
    <form
      className="bg-white px-4 py-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const input = [...open].toSorted().map((dayOfWeek) => ({
          dayOfWeek, openMinute: String(form.get(`buka-${dayOfWeek}`)), closeMinute: String(form.get(`tutup-${dayOfWeek}`)),
        }));
        run(() => putHours({ hours: input }), "Jam buka tersimpan.");
      }}
    >
      <ul className="divide-y divide-line">
        {DAY_NAMES.map((name, index) => {
          const day = index + 1;
          const hour = hours.find((item) => item.dayOfWeek === day);
          return (
            <li key={name} className="flex min-h-16 flex-wrap items-center gap-x-4 gap-y-2 py-2">
              <label className="flex min-h-11 w-32 cursor-pointer items-center gap-3 font-semibold">
                <input type="checkbox" checked={open.has(day)} className="size-5 accent-ink" onChange={(event) => { const next = new Set(open); if (event.target.checked) next.add(day); else next.delete(day); setOpen(next); }} />
                {name}
              </label>
              {open.has(day) ? (
                <div className="flex items-center gap-2">
                  <input type="time" name={`buka-${day}`} aria-label={`${name} buka`} defaultValue={formatMinute(hour?.openMinute ?? 480, ":")} required className={`${inputClass} max-w-40`} />
                  <span>sampai</span>
                  <input type="time" name={`tutup-${day}`} aria-label={`${name} tutup`} defaultValue={formatMinute(hour?.closeMinute ?? 1020, ":")} required className={`${inputClass} max-w-40`} />
                </div>
              ) : <span className="text-soft">Tutup</span>}
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-sm text-soft">Jam ini adalah informasi untuk pasien. Jam praktik dokter diatur di Jadwal mingguan.</p>
      <div className="mt-3 space-y-3">
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
        <Button type="submit" disabled={pending}>{pending ? "Menyimpan..." : "Simpan jam buka"}</Button>
      </div>
    </form>
  );
}
