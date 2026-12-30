"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import type { z } from "zod";
import { postAuth } from "@/lib/auth-client";
import { LOGIN_PATH } from "@/lib/roles";
import { Button } from "./ui/button";
import { Notice } from "./ui/notice";

/** Formulir yang berakhir dengan pengguna masuk. Skemanya sama dengan yang dipakai server. */
export function AuthForm({ path, schema, submitLabel, children }: {
  path: string; schema: z.ZodType<object>; submitLabel: string; children: ReactNode;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const input = schema.safeParse(Object.fromEntries(new FormData(form)));
    if (!input.success) {
      const issue = input.error.issues[0];
      setError(issue?.message ?? "Periksa isian.");
      const field = form.elements.namedItem(String(issue?.path[0]));
      if (field instanceof HTMLElement) field.focus();
      return;
    }
    setPending(true);
    setError(null);
    const message = await postAuth(path, input.data);
    // Halaman masuk mengalihkan sendiri ke halaman sesuai peran di database.
    if (message === null) return window.location.assign(LOGIN_PATH);
    setError(message);
    setPending(false);
  }

  return (
    // method="post" menjaga kata sandi tidak masuk ke alamat bila JavaScript belum siap.
    <form method="post" onSubmit={submit} noValidate className="space-y-4">
      {children}
      {error && <Notice tone="problem">{error}</Notice>}
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? "Sebentar..." : submitLabel}
      </Button>
    </form>
  );
}
