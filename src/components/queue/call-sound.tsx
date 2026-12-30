"use client";

import { Bell, BellRing } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { playChime } from "@/lib/chime";
import { Button } from "../ui/button";

/** Browser hanya mengizinkan bunyi setelah pengguna menekan sesuatu. */
export function CallSound({ callKeys }: { callKeys: string[] }) {
  const context = useRef<AudioContext | null>(null);
  const announced = useRef(new Set(callKeys));
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    const fresh = callKeys.filter((key) => !announced.current.has(key));
    fresh.forEach((key) => announced.current.add(key));
    if (fresh.length && context.current) playChime(context.current);
  }, [callKeys]);

  if (enabled) {
    return (
      <p className="flex items-center gap-2 font-semibold text-good">
        <BellRing aria-hidden className="size-5" /> Suara panggilan aktif selama halaman ini terbuka
      </p>
    );
  }
  return (
    <Button
      variant="quiet"
      onClick={() => {
        context.current = new AudioContext();
        playChime(context.current);
        setEnabled(true);
      }}
    >
      <Bell aria-hidden className="size-5" /> Aktifkan suara panggilan
    </Button>
  );
}
