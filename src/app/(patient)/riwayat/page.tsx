import type { Metadata } from "next";
import { Shell } from "@/components/shell";
import { formatClock, formatShortDay } from "@/lib/format";
import { paperFor } from "@/lib/paper";
import { requirePageRole } from "@/server/auth/page-guard";
import { getDb } from "@/server/db";
import { getHistory, type HistoryItem } from "@/server/queries/patient";

export const metadata: Metadata = { title: "Riwayat" };

function outcome(item: HistoryItem): { label: string; detail: string | null; tone: string } {
  if (item.status === "COMPLETED") return { label: "Selesai", detail: null, tone: "text-good" };
  if (item.status === "NO_SHOW") {
    return { label: "Tidak hadir", detail: item.walkIn ? "Tidak dihitung, karena didaftarkan di loket" : null, tone: "text-danger" };
  }
  const by = item.cancelledBy === "PATIENT" ? "Anda" : item.cancelledBy === "RECEPTIONIST" ? "resepsionis" : "klinik";
  return { label: `Dibatalkan ${by}`, detail: item.cancelReason, tone: "text-soft" };
}

export default async function HistoryPage() {
  const actor = await requirePageRole("PATIENT");
  const items = await getHistory(getDb(), actor);
  return (
    <Shell actor={actor} current="/riwayat">
      <h1 className="text-3xl font-extrabold tracking-tight">Riwayat</h1>
      {items.length === 0 ? (
        <p className="mt-4 text-lg text-soft">Reservasi yang sudah selesai atau batal akan muncul di sini.</p>
      ) : (
        <ul className="mt-5 max-w-3xl divide-y divide-line bg-white">
          {items.map((item) => {
            const { label, detail, tone } = outcome(item);
            return (
              <li key={item.recordId} className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-1 px-4 py-3.5 sm:grid-cols-[auto_1fr_auto]">
                <span className={`px-2.5 py-1 text-lg font-extrabold ${paperFor(item.letter)}`}>{item.number}</span>
                <div>
                  <p className="font-semibold">{item.doctorName}</p>
                  <p className="text-soft">{formatShortDay(item.startsAt)}, {formatClock(item.startsAt)} WIB</p>
                </div>
                <div className="col-start-2 sm:col-start-auto sm:text-right">
                  <p className={`font-semibold ${tone}`}>{label}</p>
                  {detail && <p className="text-sm text-soft">{detail}</p>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Shell>
  );
}
