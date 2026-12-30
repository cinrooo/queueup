"use client";

import { AuthForm } from "@/components/auth-form";
import { Field } from "@/components/ui/field";
import { loginSchema } from "@/lib/validation/login";

export function LoginForm() {
  return (
    <AuthForm path="/sign-in/email" schema={loginSchema} submitLabel="Masuk">
      <Field id="email" label="Email" type="email" autoComplete="username" required />
      <Field id="password" label="Kata sandi" type="password" autoComplete="current-password" required />
    </AuthForm>
  );
}
