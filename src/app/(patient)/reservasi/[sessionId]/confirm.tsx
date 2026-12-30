"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button, buttonClass } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { bookSession } from "@/server/actions/patient";

export function ConfirmBooking({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="mt-6 space-y-4">
      {error && <Notice tone="problem">{error}</Notice>}
      <div className="flex flex-wrap gap-3">
        <Button
          disabled={pending}
          onClick={() => start(async () => {
            setError(null);
            // Aman dicoba lagi bila koneksi putus: server mengembalikan nomor yang sama.
            const result = await bookSession({ sessionId }).catch(() => null);
            if (result?.ok) router.push("/dashboard");
            else setError(result?.message ?? "Koneksi terputus. Coba lagi, nomor Anda tidak akan dobel.");
          })}
        >
          {pending ? "Mengambil nomor..." : "Ambil nomor"}
        </Button>
        <Link href="/reservasi" className={buttonClass("quiet")}>Pilih sesi lain</Link>
      </div>
    </div>
  );
}
