"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { openLiveConnection, type LiveStatus } from "@/lib/live-connection";

const FALLBACK_MS = 15_000;
/** Saat tersambung pun data tetap disegarkan sesekali, karena perkiraan waktu ikut berjalan. */
const LIVE_MS = 60_000;

/**
 * Menjaga data layar tetap baru: lewat sinyal bila tersambung, atau tiap 15 detik bila tidak.
 * onChange selalu mengambil ulang data dari server; sinyalnya sendiri tidak berisi apa pun.
 */
export function useLive({ source, onChange, sessionIds = null }: {
  source: string; onChange: () => void; sessionIds?: readonly string[] | null;
}): LiveStatus {
  const [status, setStatus] = useState<LiveStatus>("connecting");
  const latest = useRef({ onChange, sessionIds });
  useEffect(() => {
    latest.current = { onChange, sessionIds };
  });

  useEffect(() => {
    let pending: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      // Beberapa sinyal yang berdekatan cukup dijawab satu pengambilan data.
      clearTimeout(pending);
      pending = setTimeout(() => latest.current.onChange(), 150);
    };
    const close = openLiveConnection({ source, onChange: soon, onStatus: setStatus, sessionIds: () => latest.current.sessionIds });
    return () => {
      clearTimeout(pending);
      close();
    };
  }, [source]);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") latest.current.onChange();
    };
    const timer = setInterval(refresh, status === "live" ? LIVE_MS : FALLBACK_MS);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [status]);
  return status;
}

export const LIVE_LABEL: Record<LiveStatus, string> = {
  connecting: "Menyambungkan...",
  live: "Langsung",
  polling: "Diperbarui tiap 15 detik",
};

/** Untuk halaman yang datanya dibuat server. */
export function LiveRefresh({ sessionIds = null }: { sessionIds?: string[] | null }) {
  const router = useRouter();
  const status = useLive({ source: "/api/realtime", onChange: () => router.refresh(), sessionIds });
  return (
    <p role="status" data-live={status} className="flex items-center gap-2 text-sm text-soft">
      <span aria-hidden className={`size-2.5 rounded-full ${status === "live" ? "bg-good" : "border-2 border-soft"}`} />
      {LIVE_LABEL[status]}
    </p>
  );
}
