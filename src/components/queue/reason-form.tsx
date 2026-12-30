"use client";

import { useId, useState, type ReactNode } from "react";
import type { ActionResult } from "@/server/actions/run";
import { Button, type ButtonVariant } from "../ui/button";
import { inputClass } from "../ui/field";
import { useStep } from "./use-step";

/** Tombol yang membuka isian alasan sebelum bertindak. */
export function ReasonForm({ open, title, reasonLabel = "Alasan", submit, variant = "quiet", defaultReason = "", children, action }: {
  open: string;
  title: string;
  reasonLabel?: string;
  submit: string;
  variant?: ButtonVariant;
  defaultReason?: string;
  children?: ReactNode;
  action: (reason: string, form: FormData) => Promise<ActionResult<unknown>>;
}) {
  const { error, pending, run } = useStep();
  const [asking, setAsking] = useState(false);
  const id = useId();
  if (!asking) return <Button variant={variant} onClick={() => setAsking(true)}>{open}</Button>;
  return (
    <form
      className="w-full border-t-2 border-ink pt-3"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        run(() => action(String(form.get("reason")), form), () => setAsking(false));
      }}
    >
      <p className="mb-3 font-semibold">{title}</p>
      <div className="flex flex-wrap items-end gap-3">
        {children}
        <div className="min-w-52 flex-1">
          <label htmlFor={id} className="mb-1 block text-sm font-semibold">{reasonLabel}</label>
          <input id={id} name="reason" defaultValue={defaultReason} maxLength={200} autoFocus={!children} className={inputClass} />
        </div>
        <Button type="submit" variant={variant === "danger" ? "danger" : "primary"} disabled={pending}>{submit}</Button>
        <Button variant="quiet" disabled={pending} onClick={() => setAsking(false)}>Tidak jadi</Button>
      </div>
      {error && <p role="alert" className="mt-2 font-semibold text-danger">{error}</p>}
    </form>
  );
}
