import "@fontsource-variable/atkinson-hyperlegible-next";
import "./globals.css";
import type { Metadata } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: { default: "QueueUp", template: "%s | QueueUp" },
  description: "Ambil nomor antrean klinik dari rumah, lalu datang saat giliran sudah dekat.",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Nonce CSP berganti di setiap permintaan, jadi tidak ada halaman yang boleh dibuat saat build.
  await connection();
  return (
    <html lang="id">
      <body>{children}</body>
    </html>
  );
}
