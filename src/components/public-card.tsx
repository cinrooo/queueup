import Link from "next/link";
import type { ReactNode } from "react";

export function PublicCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-md content-center px-4 py-10">
      <Link href="/" className="text-xl font-extrabold tracking-tight">QueueUp</Link>
      <div className="mt-4 border-t-8 border-paper-pink bg-white px-6 py-7">
        <h1 className="mb-5 text-3xl font-extrabold tracking-tight">{title}</h1>
        {children}
      </div>
    </main>
  );
}
