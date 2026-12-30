"use client";

import { useState } from "react";
import { formatWait } from "@/lib/format";
import { cancelByStaff, moveQueue } from "@/server/actions/reception";
import type { BoardRecord } from "@/server/queries/board";
import { Button } from "../ui/button";
import { inputClass } from "../ui/field";
import { useStep } from "./use-step";

function label(record: BoardRecord, lateMinutes: number) {
  if (record.isPresent) return "Hadir";
  if (record.wasSkipped) return "Dilewati, belum kembali";
  return lateMinutes > 0 ? `Terlambat ${formatWait(lateMinutes)}` : "Belum datang";
}

export function WaitingRow({ record, canManage, isToday, lateMinutes }: {
  record: BoardRecord; canManage: boolean; isToday: boolean; /** Menit sejak sesi dimulai, atau 0. */ lateMinutes: number;
}) {
  const { error, pending, run } = useStep();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const reasonId = `alasan-${record.id}`;
  return (
    <li className="px-5 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="w-16 text-lg font-extrabold">{record.number}</span>
        <span className="min-w-32 flex-1">
          <span className="block font-semibold">{record.patientName}</span>
          <span className={`text-sm ${record.isPresent ? "text-good" : "text-soft"}`}>
            {label(record, lateMinutes)}{record.walkIn && ", daftar di loket"}
          </span>
        </span>
        {canManage && !cancelling && (
          <span className="flex gap-2">
            {!record.isPresent && isToday && (
              <Button variant="quiet" disabled={pending} onClick={() => run(() => moveQueue("checkIn", record.id))} aria-label={`${record.wasSkipped ? "Datang kembali" : "Check-in"} ${record.number}`}>
                {record.wasSkipped ? "Datang kembali" : "Check-in"}
              </Button>
            )}
            <button type="button" onClick={() => setCancelling(true)} aria-label={`Batalkan ${record.number}`} className="min-h-11 px-2 font-semibold text-soft underline hover:text-danger">
              Batalkan
            </button>
          </span>
        )}
      </div>
      {cancelling && (
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            run(() => cancelByStaff({ recordId: record.id, reason }), () => setCancelling(false));
          }}
        >
          <div className="min-w-52 flex-1">
            <label htmlFor={reasonId} className="mb-1 block text-sm font-semibold">Alasan pembatalan {record.number}</label>
            <input id={reasonId} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={200} autoFocus className={inputClass} />
          </div>
          <Button type="submit" variant="danger" disabled={pending}>Batalkan nomor</Button>
          <Button variant="quiet" disabled={pending} onClick={() => setCancelling(false)}>Tidak jadi</Button>
        </form>
      )}
      {error && <p role="alert" className="mt-2 font-semibold text-danger">{error}</p>}
    </li>
  );
}
