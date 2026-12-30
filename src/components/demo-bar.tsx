"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { UserRole } from "@/generated/prisma/enums";
import { postAuth } from "@/lib/auth-client";
import { formatClock } from "@/lib/format";
import { LOGIN_PATH, ROLE_LABEL } from "@/lib/roles";
import { tickDemo } from "@/server/actions/demo";

const ROLES: UserRole[] = ["PATIENT", "RECEPTIONIST", "DOCTOR", "ADMIN"];

/** Berganti peran, sekaligus menjalankan simulasi bila tab ini sedang memegang giliran. */
export function DemoBar({ role, expiresAt }: { role: UserRole; expiresAt: Date }) {
  const router = useRouter();
  const [pending, setPending] = useState<UserRole | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const tabId = crypto.randomUUID();
    let active = true;
    const tick = async () => {
      const result = await tickDemo(tabId).catch(() => null);
      if (active && result?.ok && result.data.step) router.refresh();
    };
    void tick();
    const timer = setInterval(tick, 10_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [router]);

  async function switchTo(next: UserRole) {
    setPending(next);
    const message = await postAuth("/demo/role", { role: next });
    if (message === null) return window.location.assign(LOGIN_PATH);
    setError(message);
    setPending(null);
  }

  return (
    <div className="bg-ink text-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2">
        <p className="text-sm">Demo, berlaku sampai {formatClock(expiresAt)} WIB. Lihat sebagai:</p>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Ganti peran demo">
          {ROLES.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={item === role}
              disabled={pending !== null || item === role}
              onClick={() => switchTo(item)}
              className="min-h-9 rounded px-3 text-sm font-semibold hover:bg-white/15 aria-pressed:bg-white aria-pressed:text-ink"
            >
              {ROLE_LABEL[item]}
            </button>
          ))}
        </div>
        {error && <p role="alert" className="text-sm">{error}</p>}
      </div>
    </div>
  );
}
