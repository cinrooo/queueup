"use client";

import { useState, useTransition } from "react";
import { cancelOwn } from "@/server/actions/patient";
import { Button } from "../ui/button";

export function CancelOwn({ recordId, number }: { recordId: string; number: string }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!asking) {
    return <Button variant="quiet" onClick={() => setAsking(true)}>Batalkan reservasi</Button>;
  }
  return (
    <div role="group" aria-label={`Batalkan nomor ${number}`}>
      <p className="mb-3 font-semibold">Batalkan nomor {number}? Nomor ini tidak bisa dipakai lagi.</p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="danger"
          disabled={pending}
          onClick={() => start(async () => {
            const result = await cancelOwn({ recordId });
            if (!result.ok) setError(result.message);
          })}
        >
          {pending ? "Membatalkan..." : "Ya, batalkan"}
        </Button>
        <Button variant="quiet" disabled={pending} onClick={() => setAsking(false)}>Tidak jadi</Button>
      </div>
      {error && <p role="alert" className="mt-2 font-semibold text-danger">{error}</p>}
    </div>
  );
}
