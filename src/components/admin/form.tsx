"use client";

import { useId, useState, useTransition, type ReactNode } from "react";
import type { AdminResult } from "@/server/actions/admin";
import { Button, type ButtonVariant } from "../ui/button";
import { inputClass } from "../ui/field";
import { Notice } from "../ui/notice";

type Fields = Record<string, unknown>;
type Save = (input: Fields) => Promise<AdminResult>;
const OFFLINE = "Tidak tersambung ke server. Periksa internet, lalu coba lagi.";

/** Menjalankan satu tindakan admin dan menampung pesan berhasil atau penolakannya. */
export function useSave() {
  const [message, setMessage] = useState<{ tone: "good" | "problem"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const run = (work: () => Promise<AdminResult>, success: string, onDone?: () => void) =>
    start(async () => {
      setMessage(null);
      const result = await work().catch(() => null);
      if (!result?.ok) return setMessage({ tone: "problem", text: result?.message ?? OFFLINE });
      setMessage({ tone: "good", text: [success, result.data].filter(Boolean).join(" ") });
      onDone?.();
    });
  return { message, pending, run, clear: () => setMessage(null) };
}

/** Tombol yang membuka isian. Setelah tersimpan, isiannya tertutup dan pesannya tinggal. */
export function OpenForm({ open, label, title, submit, success, save, fixed = {}, children, variant = "quiet" }: {
  open: string;
  /** Nama lengkap tombolnya untuk pembaca layar, misalnya "Ubah dr. Sari". */
  label?: string;
  title: string;
  submit: string;
  success: string;
  save: Save;
  /** Nilai tetap yang ikut dikirim, seperti id. */
  fixed?: Fields;
  children: ReactNode;
  variant?: ButtonVariant;
}) {
  const { message, pending, run, clear } = useSave();
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <div className="space-y-2">
        <Button variant={variant} aria-label={label} onClick={() => { clear(); setAsking(true); }}>{open}</Button>
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
      </div>
    );
  }
  return (
    <form
      aria-label={label ?? title}
      className="w-full space-y-4 border-t-2 border-ink pt-3"
      onSubmit={(event) => {
        event.preventDefault();
        const input = { ...Object.fromEntries(new FormData(event.currentTarget)), ...fixed };
        run(() => save(input), success, () => setAsking(false));
      }}
    >
      <p className="font-semibold">{title}</p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant={variant === "danger" ? "danger" : "primary"} disabled={pending}>{pending ? "Menyimpan..." : submit}</Button>
        <Button variant="quiet" disabled={pending} onClick={() => { clear(); setAsking(false); }}>Tidak jadi</Button>
      </div>
    </form>
  );
}

/** Tombol dengan satu pertanyaan sebelum bertindak. */
export function ConfirmButton({ open, label, question, submit, success, save, input, variant = "quiet" }: {
  open: string; label?: string; question: string; submit: string; success: string; save: Save; input: Fields; variant?: ButtonVariant;
}) {
  return <OpenForm open={open} label={label} title={question} submit={submit} success={success} save={save} fixed={input} variant={variant}>{null}</OpenForm>;
}

type Control = { label: string; name: string; hint?: string };

export function Input({ label, name, hint, ...props }: Control & Omit<React.InputHTMLAttributes<HTMLInputElement>, "id" | "name">) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block font-semibold">{label}</label>
      <input id={id} name={name} className={inputClass} aria-describedby={hint ? `${id}-hint` : undefined} {...props} />
      {hint && <p id={`${id}-hint`} className="mt-1 text-sm text-soft">{hint}</p>}
    </div>
  );
}

export function Select({ label, name, hint, options, empty, ...props }: Control & {
  options: readonly { value: string; label: string }[]; empty?: string;
} & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "id" | "name">) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block font-semibold">{label}</label>
      <select id={id} name={name} className={inputClass} aria-describedby={hint ? `${id}-hint` : undefined} {...props}>
        {empty !== undefined && <option value="">{empty}</option>}
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      {hint && <p id={`${id}-hint`} className="mt-1 text-sm text-soft">{hint}</p>}
    </div>
  );
}
