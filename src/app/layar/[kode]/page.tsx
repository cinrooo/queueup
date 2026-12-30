import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { clientIp } from "@/lib/client-ip";
import { getDb } from "@/server/db";
import { getTvData } from "@/server/queries/tv";
import { TvScreen } from "./tv-screen";

export const metadata: Metadata = { title: "Layar antrean", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function TvPage({ params }: PageProps<"/layar/[kode]">) {
  const { kode } = await params;
  const data = await getTvData(getDb(), kode, clientIp(await headers()));
  if (typeof data === "string") notFound();
  return <TvScreen code={kode} initial={data} />;
}
