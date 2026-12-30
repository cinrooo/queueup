import Link from "next/link";
import type { ReactNode } from "react";
import { getDb } from "@/server/db";
import type { Actor } from "@/server/policies/authorize";
import { getDemoExpiry } from "@/server/services/demo";
import { DemoBar } from "./demo-bar";
import { LogoutButton } from "./logout-button";
import { ROLE_HOME } from "@/lib/roles";

const PATIENT_LINKS = [
  { href: "/dashboard", label: "Nomor saya" },
  { href: "/reservasi", label: "Buat reservasi" },
  { href: "/riwayat", label: "Riwayat" },
];
const DESK_LINKS = [{ href: "/loket", label: "Loket" }, { href: "/jadwal", label: "Jadwal" }];
const LINKS: Record<Actor["role"], typeof PATIENT_LINKS> = {
  PATIENT: PATIENT_LINKS,
  DOCTOR: [{ href: "/dokter", label: "Sesi saya" }, { href: "/dokter/ringkasan", label: "Ringkasan" }],
  RECEPTIONIST: DESK_LINKS,
  ADMIN: [{ href: "/admin", label: "Pantauan" }, ...DESK_LINKS, { href: "/admin/laporan", label: "Laporan" }, { href: "/admin/dokter", label: "Kelola" }],
};

export async function Shell({ actor, current, children }: { actor: Actor; current: string; children: ReactNode }) {
  const demoExpiresAt = await getDemoExpiry(getDb(), actor);
  const links = LINKS[actor.role];
  return (
    <div className="min-h-dvh">
      {demoExpiresAt && <DemoBar role={actor.role} expiresAt={demoExpiresAt} />}
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 px-4 py-1.5">
          <Link href={ROLE_HOME[actor.role]} className="py-2 text-xl font-extrabold tracking-tight">
            QueueUp
          </Link>
          <nav aria-label="Menu utama" className="order-last flex w-full gap-5 overflow-x-auto sm:order-none sm:w-auto">
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                aria-current={link.href === current ? "page" : undefined}
                className="border-b-4 border-transparent py-2 font-semibold whitespace-nowrap text-soft hover:text-ink aria-[current=page]:border-ink aria-[current=page]:text-ink"
              >
                {link.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden text-soft md:inline">{actor.name}</span>
            <LogoutButton />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 sm:py-8">{children}</main>
    </div>
  );
}
