"use client";

import { askLeave, cancelWholeSession, declineLeaveRequest } from "@/server/actions/session";
import { ReasonForm } from "./reason-form";

export function AskLeave({ sessionId }: { sessionId: string }) {
  return (
    <ReasonForm
      open="Ajukan libur"
      title="Admin yang memutuskan. Sampai diputuskan, sesi ini tetap menerima pasien."
      submit="Kirim pengajuan"
      action={(reason) => askLeave({ sessionId, reason })}
    />
  );
}

export function DecideLeave({ sessionId, bookedCount, leaveReason }: { sessionId: string; bookedCount: number; leaveReason: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      <ReasonForm
        open="Setujui dan batalkan sesi"
        title={bookedCount > 0 ? `${bookedCount} nomor di sesi ini ikut batal, dan pasiennya diberi tahu.` : "Belum ada pasien di sesi ini."}
        reasonLabel="Alasan, akan dibaca pasien"
        defaultReason={leaveReason}
        submit="Batalkan sesi ini"
        variant="danger"
        action={(reason) => cancelWholeSession({ sessionId, reason })}
      />
      <ReasonForm
        open="Tolak"
        title="Dokter akan melihat alasan ini di halamannya."
        submit="Tolak pengajuan"
        action={(reason) => declineLeaveRequest({ sessionId, reason })}
      />
    </div>
  );
}
