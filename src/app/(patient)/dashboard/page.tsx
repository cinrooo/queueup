import type { Metadata } from "next";
import Link from "next/link";
import { LiveRefresh } from "@/components/live";
import { CallSound } from "@/components/queue/call-sound";
import { CancelOwn } from "@/components/queue/cancel-own";
import { Ticket } from "@/components/queue/ticket";
import { Shell } from "@/components/shell";
import { buttonClass } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { formatClock, formatDay } from "@/lib/format";
import { requirePageRole } from "@/server/auth/page-guard";
import { getDb } from "@/server/db";
import { getPatientHome, markNotificationsRead, type PatientNotification } from "@/server/queries/patient";

export const metadata: Metadata = { title: "Nomor saya" };

function describe({ kind, number, doctorName, reason }: PatientNotification): string {
  switch (kind) {
    case "RESERVED": return `Reservasi berhasil. Nomor Anda ${number} untuk ${doctorName}.`;
    case "NEAR_TURN": return `Giliran nomor ${number} sudah dekat. Bersiaplah di sekitar ruangan.`;
    case "CALLED": return `Nomor ${number} dipanggil.`;
    case "SKIPPED": return `Nomor ${number} terlewat, tetapi masih berlaku. Lapor ke resepsionis.`;
    case "CANCELLED": return `Nomor ${number} dibatalkan.${reason ? ` Alasan: ${reason}.` : ""}`;
    case "NO_SHOW": return `Nomor ${number} ditandai tidak hadir.`;
  }
}

export default async function PatientPage() {
  const actor = await requirePageRole("PATIENT");
  const db = getDb();
  const { now, tickets, notifications, blockedUntil } = await getPatientHome(db, actor);
  if (notifications.some((item) => item.isNew)) await markNotificationsRead(db, actor);

  return (
    <Shell actor={actor} current="/dashboard">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <h1 className="text-3xl font-extrabold tracking-tight">Nomor saya</h1>
        {/* Hanya menyegarkan bila sesinya sendiri yang berubah. */}
        <LiveRefresh sessionIds={tickets.map((ticket) => ticket.sessionId)} />
      </div>
      {blockedUntil && (
        <div className="mt-4 max-w-2xl">
          <Notice tone="problem">
            Reservasi online ditutup untuk akun ini sampai {formatDay(blockedUntil)}, karena tiga kali tidak hadir dalam 30
            hari. Reservasi yang sudah ada tetap berlaku, dan Anda tetap bisa mendaftar langsung di loket.
          </Notice>
        </div>
      )}
      <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div>
          {tickets.length === 0 ? (
            <div className="max-w-md rounded-md border-2 border-dashed border-ink/30 px-6 py-10">
              <p className="text-xl font-extrabold">Belum ada nomor antrean</p>
              <p className="mt-1 text-soft">Pilih dokter dan sesi untuk mendapat nomor.</p>
              {!blockedUntil && <Link href="/reservasi" className={buttonClass("primary", "mt-5")}>Buat reservasi</Link>}
            </div>
          ) : (
            <>
              <div className="mb-5">
                <CallSound callKeys={tickets.filter((ticket) => ticket.status === "CALLED").map((ticket) => ticket.callKey)} />
              </div>
              <ul className="flex flex-wrap items-start gap-6">
                {tickets.map((ticket) => (
                  <li key={ticket.recordId} className="w-full max-w-md">
                    <Ticket ticket={ticket} now={now}>
                      <div className="mt-5">
                        {ticket.canCancel ? (
                          <CancelOwn recordId={ticket.recordId} number={ticket.number} />
                        ) : (
                          ticket.status === "WAITING" && (
                            <p className="text-sm">Untuk membatalkan kurang dari 2 jam sebelum sesi, hubungi resepsionis.</p>
                          )
                        )}
                      </div>
                    </Ticket>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
        <section aria-labelledby="kabar">
          <h2 id="kabar" className="text-lg font-extrabold">Kabar terbaru</h2>
          {notifications.length === 0 ? (
            <p className="mt-2 text-soft">Kabar tentang nomor Anda akan muncul di sini.</p>
          ) : (
            <ul className="mt-2 divide-y divide-line border-y border-line">
              {notifications.map((item) => (
                <li key={item.id} className="py-3">
                  <p className={item.isNew ? "font-extrabold" : ""}>{describe(item)}</p>
                  <p className="text-sm text-soft">{formatDay(item.createdAt)}, {formatClock(item.createdAt)}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Shell>
  );
}
