import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PublicCard } from "@/components/public-card";
import { Notice } from "@/components/ui/notice";
import { ROLE_HOME } from "@/lib/roles";
import { getPageActor } from "@/server/auth/page-guard";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Masuk" };

const NOTICES: Record<string, string> = {
  account_inactive: "Akun ini sudah dinonaktifkan. Hubungi klinik.",
  demo_expired: "Demo ini sudah berakhir. Anda bisa memulai demo baru dari halaman depan.",
};

export default async function LoginPage({ searchParams }: PageProps<"/masuk">) {
  const result = await getPageActor();
  if ("actor" in result) redirect(ROLE_HOME[result.actor.role]);

  const { alasan } = await searchParams;
  const notice = typeof alasan === "string" && Object.hasOwn(NOTICES, alasan) ? NOTICES[alasan] : undefined;
  return (
    <PublicCard title="Masuk">
      {notice && <div className="mb-5"><Notice>{notice}</Notice></div>}
      <LoginForm />
      <p className="mt-6">
        Belum punya akun? <Link href="/daftar" className="font-semibold underline">Daftar sebagai pasien</Link>
      </p>
    </PublicCard>
  );
}
