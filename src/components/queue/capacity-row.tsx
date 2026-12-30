import type { ReactNode } from "react";
import { formatRange, SLOT_LABEL } from "@/lib/format";
import { paperFor } from "@/lib/paper";
import type { UpcomingSession } from "@/server/queries/board";
import { SESSION_STATUS } from "./board";

/** Satu sesi dengan kapasitasnya. title menggantikan nama dokter bila semua barisnya milik satu dokter. */
export function CapacityRow({ session, title = session.doctorName, children }: { session: UpcomingSession; title?: string; children?: ReactNode }) {
  const full = session.bookedCount >= session.capacity;
  return (
    <li className="bg-white px-4 py-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span aria-hidden className={`grid size-11 place-content-center text-xl font-extrabold ${paperFor(session.letter)}`}>{session.letter}</span>
        <div className="min-w-48 flex-1">
          <p className="font-extrabold">{title}</p>
          <p className="text-soft">{SLOT_LABEL[session.slot]}, {formatRange(session.startsAt, session.endsAt)}, {session.room}</p>
        </div>
        <div className="w-44">
          <p className="flex justify-between gap-2 text-sm">
            <span><strong>{session.bookedCount}</strong> dari {session.capacity}</span>
            <span className={session.status === "OPEN" && !full ? "text-soft" : "font-semibold"}>
              {session.status !== "OPEN" ? SESSION_STATUS[session.status] : full ? "Penuh" : `Sisa ${session.capacity - session.bookedCount}`}
            </span>
          </p>
          <div aria-hidden className="mt-1 h-2 bg-line"><div className="h-full bg-ink" style={{ width: `${Math.min(100, (session.bookedCount / session.capacity) * 100)}%` }} /></div>
        </div>
      </div>
      {children && <div className="mt-3">{children}</div>}
    </li>
  );
}
