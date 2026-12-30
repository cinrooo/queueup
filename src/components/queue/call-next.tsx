"use client";

import { callNextPatient } from "@/server/actions/reception";
import { Button } from "../ui/button";
import { useStep } from "./use-step";

export function CallNext({ sessionId, disabled }: { sessionId: string; disabled: boolean }) {
  const { error, pending, run } = useStep();
  return (
    <div>
      <Button disabled={disabled || pending} onClick={() => run(() => callNextPatient(sessionId))} className="w-full sm:w-auto">
        Panggil berikutnya
      </Button>
      {error && <p role="alert" className="mt-2 font-semibold text-danger">{error}</p>}
    </div>
  );
}
