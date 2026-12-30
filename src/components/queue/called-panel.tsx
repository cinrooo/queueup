"use client";

import { useEffect, useState } from "react";
import { moveQueue } from "@/server/actions/reception";
import type { BoardRecord } from "@/server/queries/board";
import { Button } from "../ui/button";
import { useStep } from "./use-step";

/** Tindakan untuk nomor yang sedang dipanggil. Batas 2 menitnya diperiksa lagi oleh server. */
export function CalledActions({ record, waitSeconds, canMarkNoShow, roomBusy }: {
  record: BoardRecord; waitSeconds: number; canMarkNoShow: boolean; roomBusy: boolean;
}) {
  const { error, pending, run } = useStep();
  const [left, setLeft] = useState(waitSeconds);
  useEffect(() => {
    const endsAt = Date.now() + waitSeconds * 1000;
    const timer = setInterval(() => setLeft(Math.max(0, Math.ceil((endsAt - Date.now()) / 1000))), 1000);
    return () => clearInterval(timer);
  }, [waitSeconds]);

  const early = left > 0;
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <Button disabled={pending || roomBusy} onClick={() => run(() => moveQueue("start", record.id))}>Mulai konsultasi</Button>
        {!record.recalled && (
          <Button variant="quiet" disabled={pending || early} onClick={() => run(() => moveQueue("recall", record.id))}>Panggil ulang</Button>
        )}
        {!record.skipUsed && (
          <Button variant="quiet" disabled={pending || early} onClick={() => run(() => moveQueue("skip", record.id))}>Lewati</Button>
        )}
        {canMarkNoShow && record.recalled && (
          <Button variant="danger" disabled={pending} onClick={() => run(() => moveQueue("noShow", record.id))}>Tidak hadir</Button>
        )}
      </div>
      {roomBusy && <p className="mt-2 text-sm">Konsultasi bisa dimulai setelah pasien sebelumnya selesai.</p>}
      {early && !(record.recalled && record.skipUsed) && (
        <p className="mt-2 text-sm">
          {[!record.recalled && "Panggil ulang", !record.skipUsed && "lewati"].filter(Boolean).join(" dan ")} bisa dipakai dalam{" "}
          {Math.floor(left / 60)}.{String(left % 60).padStart(2, "0")} menit.
        </p>
      )}
      {error && <p role="alert" className="mt-2 font-semibold text-danger">{error}</p>}
    </div>
  );
}

export function FinishButton({ recordId }: { recordId: string }) {
  const { error, pending, run } = useStep();
  return (
    <div>
      <Button disabled={pending} onClick={() => run(() => moveQueue("finish", recordId))}>Selesai konsultasi</Button>
      {error && <p role="alert" className="mt-2 font-semibold text-danger">{error}</p>}
    </div>
  );
}
