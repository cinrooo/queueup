import type { Metadata } from "next";
import { LiveRefresh } from "@/components/live";
import { CapacityRow } from "@/components/queue/capacity-row";
import { SessionTools } from "@/components/queue/session-tools";
import { Shell } from "@/components/shell";
import { formatDay } from "@/lib/format";
import { requirePageRole } from "@/server/auth/page-guard";
import { getDb } from "@/server/db";
import { getUpcoming } from "@/server/queries/board";

export const metadata: Metadata = { title: "Jadwal" };

/** Kapasitas sesi yang akan datang. Polanya diatur admin di halaman Jadwal mingguan. */
export default async function SchedulePage() {
  const actor = await requirePageRole("RECEPTIONIST", "ADMIN");
  const { sessions } = await getUpcoming(getDb(), actor);
  const days = Map.groupBy(sessions, (session) => session.sessionDate);
  return (
    <Shell actor={actor} current="/jadwal">
      <h1 className="text-3xl font-extrabold tracking-tight">Jadwal dan kapasitas</h1>
      <LiveRefresh />
      {days.size === 0 && <p className="mt-6 text-lg text-soft">Belum ada sesi sampai 7 hari ke depan.</p>}
      <div className="mt-6 max-w-4xl space-y-7">
        {[...days].map(([date, items]) => (
          <section key={date} aria-labelledby={date}>
            <h2 id={date} className="mb-2 text-lg font-extrabold">{formatDay(items[0]!.startsAt)}</h2>
            <ul className="space-y-px">
              {items.map((session) => (
                <CapacityRow key={session.id} session={session}>
                  <SessionTools session={session} canCancel={actor.role === "ADMIN"} canClose={false} />
                </CapacityRow>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Shell>
  );
}
