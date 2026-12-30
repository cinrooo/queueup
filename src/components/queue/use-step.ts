"use client";

import { useState, useTransition } from "react";
import type { ActionResult } from "@/server/actions/run";

/** Menjalankan satu tindakan server dan menyimpan pesan penolakannya. */
export function useStep() {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (work: () => Promise<ActionResult<unknown>>, onDone?: () => void) =>
    start(async () => {
      setError(null);
      const result = await work().catch(() => null);
      if (result?.ok) onDone?.();
      else setError(result?.message ?? "Tidak tersambung ke server. Periksa internet, lalu coba lagi.");
    });
  return { error, pending, run };
}
