"use client";

import Link from "next/link";
import { useState } from "react";
import type { SessionStatus } from "@/generated/prisma/enums";
import { changeCapacity } from "@/server/actions/admin";
import { addSessionQuota, cancelWholeSession, closeSessionRegistration } from "@/server/actions/session";
import { Button, buttonClass } from "../ui/button";
import { inputClass } from "../ui/field";
import { ReasonForm } from "./reason-form";
import { useStep } from "./use-step";

type Props = {
  session: { id: string; status: SessionStatus; capacity: number; bookedCount: number; letter: string };
  /** Pembatalan sesi dan pengaturan kuota hanya milik admin. */
  canCancel: boolean;
  /** Halaman jadwal tidak menawarkan penutupan, karena sesinya belum berjalan. */
  canClose: boolean;
};

export function SessionTools({ session, canCancel, canClose }: Props) {
  const { id, status, capacity, bookedCount } = session;
  if (status !== "OPEN" && status !== "REGISTRATION_CLOSED") return null;
  return (
    <div className="flex flex-wrap items-start gap-2">
      {status === "OPEN" && (
        <ReasonForm
          open="Tambah kuota"
          title={`Kuota sekarang ${capacity} tempat.`}
          submit="Tambah"
          action={(reason, form) => addSessionQuota({ sessionId: id, amount: String(form.get("amount")), reason, expectedCapacity: capacity })}
        >
          <div className="w-28">
            <label htmlFor={`kuota-${id}`} className="mb-1 block text-sm font-semibold">Tambahan</label>
            <input id={`kuota-${id}`} name="amount" type="number" min={1} max={20} defaultValue={1} autoFocus className={inputClass} />
          </div>
        </ReasonForm>
      )}
      {status === "OPEN" && canCancel && (
        <ReasonForm
          open="Atur kuota"
          title={`Kuota sekarang ${capacity} tempat, ${bookedCount} di antaranya terpakai.`}
          submit="Simpan kuota"
          action={(reason, form) => changeCapacity({ sessionId: id, capacity: String(form.get("capacity")), reason, expectedCapacity: capacity })}
        >
          <div className="w-28">
            <label htmlFor={`atur-${id}`} className="mb-1 block text-sm font-semibold">Kuota baru</label>
            <input id={`atur-${id}`} name="capacity" type="number" min={Math.max(1, bookedCount)} max={500} defaultValue={capacity} autoFocus className={inputClass} />
          </div>
        </ReasonForm>
      )}
      {status === "OPEN" && canClose && <CloseRegistration sessionId={id} />}
      {status === "REGISTRATION_CLOSED" && <Link href={`/loket/sesi/${id}`} className={buttonClass()}>Tinjau dan selesaikan sesi</Link>}
      {canCancel && (
        <ReasonForm
          open="Batalkan sesi"
          title="Semua nomor yang menunggu dan dipanggil ikut batal, dan pasiennya diberi tahu. Konsultasi yang sedang berjalan tetap diselesaikan."
          reasonLabel="Alasan, akan dibaca pasien"
          submit="Batalkan sesi ini"
          variant="danger"
          action={(reason) => cancelWholeSession({ sessionId: id, reason })}
        />
      )}
    </div>
  );
}

function CloseRegistration({ sessionId }: { sessionId: string }) {
  const { error, pending, run } = useStep();
  const [asking, setAsking] = useState(false);
  if (!asking) return <Button variant="quiet" onClick={() => setAsking(true)}>Tutup pendaftaran</Button>;
  return (
    <div className="w-full border-t-2 border-ink pt-3">
      <p className="mb-3 font-semibold">Setelah ditutup, sesi ini tidak bisa menerima pasien baru lagi. Pasien yang sudah punya nomor tetap dilayani.</p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={pending} onClick={() => run(() => closeSessionRegistration(sessionId))}>Ya, tutup pendaftaran</Button>
        <Button variant="quiet" disabled={pending} onClick={() => setAsking(false)}>Tidak jadi</Button>
      </div>
      {error && <p role="alert" className="mt-2 font-semibold text-danger">{error}</p>}
    </div>
  );
}
