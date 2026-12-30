"use client";

import { FinishButton } from "@/components/queue/called-panel";
import { useStep } from "@/components/queue/use-step";
import { Button } from "@/components/ui/button";
import { reviewOutcome } from "@/lib/rules/queue";
import { finishSession, reviewNumber } from "@/server/actions/session";
import type { BoardRecord } from "@/server/queries/board";

function explain(record: BoardRecord): string {
  if (record.status === "IN_CONSULTATION") return "Sedang konsultasi. Tunggu sampai selesai.";
  if (record.status === "CALLED") return "Dipanggil dan tidak muncul.";
  if (record.isPresent) return "Hadir, tetapi tidak sempat dilayani. Tidak dihitung sebagai ketidakhadiran.";
  return record.wasSkipped ? "Dilewati dan tidak kembali." : "Tidak pernah datang.";
}

export function ReviewRow({ record }: { record: BoardRecord }) {
  const { error, pending, run } = useStep();
  const outcome = reviewOutcome(record);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
      <span className="w-16 text-lg font-extrabold">{record.number}</span>
      <span className="min-w-48 flex-1">
        <span className="block font-semibold">{record.patientName}</span>
        <span className="block text-sm text-soft">
          {explain(record)}
          {outcome === "NO_SHOW" && (record.walkIn ? " Walk-in tidak dihitung sebagai ketidakhadiran." : " Dihitung satu ketidakhadiran.")}
        </span>
      </span>
      {outcome ? (
        <Button
          variant={outcome === "NO_SHOW" ? "danger" : "quiet"}
          disabled={pending}
          aria-label={`${outcome === "NO_SHOW" ? "Tidak hadir" : "Batalkan oleh klinik"} ${record.number}`}
          onClick={() => run(() => reviewNumber({ recordId: record.id, expected: outcome }))}
        >
          {outcome === "NO_SHOW" ? "Tandai tidak hadir" : "Batalkan oleh klinik"}
        </Button>
      ) : (
        <FinishButton recordId={record.id} />
      )}
      {error && <p role="alert" className="w-full font-semibold text-danger">{error}</p>}
    </li>
  );
}

export function FinishSession({ sessionId, remaining }: { sessionId: string; remaining: number }) {
  const { error, pending, run } = useStep();
  return (
    <div>
      <Button disabled={pending || remaining > 0} onClick={() => run(() => finishSession(sessionId))}>Selesaikan sesi</Button>
      {remaining > 0 && <p className="mt-2 text-soft">Putuskan {remaining} nomor di atas lebih dulu.</p>}
      {error && <p role="alert" className="mt-2 font-semibold text-danger">{error}</p>}
    </div>
  );
}
