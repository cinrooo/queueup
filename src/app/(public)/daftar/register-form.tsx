"use client";

import { AuthForm } from "@/components/auth-form";
import { Field } from "@/components/ui/field";
import { PASSWORD_MIN } from "@/lib/validation/login";
import { registerSchema } from "@/lib/validation/register";

export function RegisterForm() {
  return (
    <AuthForm path="/register" schema={registerSchema} submitLabel="Daftar">
      <Field id="name" label="Nama" autoComplete="name" hint="Nama depan tampil di layar TV saat Anda dipanggil." required />
      <Field id="phone" label="Nomor telepon" type="tel" autoComplete="tel" placeholder="0812 3456 7890" required />
      <Field id="email" label="Email" type="email" autoComplete="email" required />
      <Field id="password" label="Kata sandi" type="password" autoComplete="new-password" hint={`Minimal ${PASSWORD_MIN} karakter.`} required />
    </AuthForm>
  );
}
