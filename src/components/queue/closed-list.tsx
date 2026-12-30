"use client";

import { formatClock } from "@/lib/format";
import { addWalkIn } from "@/server/actions/reception";
import type { BoardRecord } from "@/server/queries/board";
import { useStep } from "./use-step";

const OUTCOME: Partial<Record<BoardRecord["status"], string>> = {
  COMPLETED: "Selesai", CANCELLED: "Dibatalkan", NO_SHOW: "Tidak hadir",
};

/** Nomor yang sudah berakhir. Pasien yang ditandai tidak hadir bisa diberi nomor baru. */
export function ClosedList({ sessionId, records, canReissue, activePatientIds }: {
  sessionId: string; records: BoardRecord[]; canReissue: boolean; activePatientIds: string[];
}) {
  if (records.length === 0) return null;
  const count = (status: string) => records.filter((record) => record.status === status).length;
  return (
    <details className="border-t border-line px-5 py-3">
      <summary className="min-h-8 cursor-pointer text-soft">
        Selesai {count("COMPLETED")}, dibatalkan {count("CANCELLED")}, tidak hadir {count("NO_SHOW")}
      </summary>
      <ul className="mt-2 divide-y divide-line">
        {records.map((record) => (
          <ClosedRow
            key={record.id}
            sessionId={sessionId}
            record={record}
            canReissue={canReissue && record.status === "NO_SHOW" && !activePatientIds.includes(record.patientId)}
          />
        ))}
      </ul>
    </details>
  );
}

function ClosedRow({ sessionId, record, canReissue }: { sessionId: string; record: BoardRecord; canReissue: boolean }) {
  const { error, pending, run } = useStep();
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
      <span className="w-16 font-extrabold">{record.number}</span>
      <span className="flex-1">{record.patientName}</span>
      <span className="text-sm text-soft">{OUTCOME[record.status]}{record.finishedAt && `, ${formatClock(record.finishedAt)}`}</span>
      {canReissue && (
        <button
          type="button"
          disabled={pending}
          onClick={() => run(() => addWalkIn({ sessionId, patient: { patientId: record.patientId } }))}
          className="min-h-11 font-semibold underline"
          aria-label={`Beri nomor baru untuk ${record.patientName}`}
        >
          Beri nomor baru
        </button>
      )}
      {error && <p role="alert" className="w-full font-semibold text-danger">{error}</p>}
    </li>
  );
}
