import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PublicCard } from "@/components/public-card";
import { ROLE_HOME } from "@/lib/roles";
import { getPageActor } from "@/server/auth/page-guard";
import { RegisterForm } from "./register-form";

export const metadata: Metadata = { title: "Daftar" };

export default async function RegisterPage() {
  const result = await getPageActor();
  if ("actor" in result) redirect(ROLE_HOME[result.actor.role]);
  return (
    <PublicCard title="Daftar sebagai pasien">
      <RegisterForm />
      <p className="mt-6">
        Sudah punya akun? <Link href="/masuk" className="font-semibold underline">Masuk</Link>
      </p>
    </PublicCard>
  );
}
