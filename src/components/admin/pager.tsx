import Link from "next/link";
import { buttonClass } from "../ui/button";

/** Nomor halaman dari alamat. Isian yang aneh dianggap halaman pertama. */
export function readPage(value: string | string[] | undefined): number {
  const page = typeof value === "string" && /^\d{1,4}$/.test(value) ? Number(value) : 1;
  return Math.max(1, page);
}

export function Pager({ path, params, page, total, size }: {
  path: string; params: Record<string, string | null>; page: number; total: number; size: number;
}) {
  const last = Math.max(1, Math.ceil(total / size));
  if (last === 1 && page === 1) return null;
  const href = (target: number) => {
    const query = new URLSearchParams(Object.entries(params).flatMap(([key, value]) => (value ? [[key, value]] : [])));
    query.set("halaman", String(target));
    return `${path}?${query}`;
  };
  return (
    <nav aria-label="Halaman" className="mt-4 flex flex-wrap items-center gap-3">
      {page > 1 && <Link href={href(Math.min(page - 1, last))} className={buttonClass("quiet")}>Sebelumnya</Link>}
      <span>Halaman {page} dari {last}</span>
      {page < last && <Link href={href(page + 1)} className={buttonClass("quiet")}>Berikutnya</Link>}
    </nav>
  );
}
