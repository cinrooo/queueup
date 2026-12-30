import Link from "next/link";

const TABS = [
  { href: "/admin/dokter", label: "Dokter" },
  { href: "/admin/jadwal-mingguan", label: "Jadwal mingguan" },
  { href: "/admin/klinik", label: "Data klinik" },
  { href: "/admin/akun", label: "Akun" },
  { href: "/admin/ketidakhadiran", label: "Ketidakhadiran" },
  { href: "/admin/log", label: "Catatan aktivitas" },
] as const;

/** Menu halaman pengelolaan, dengan judul halamannya. */
export function ManageHeader({ current, title, children }: { current: (typeof TABS)[number]["href"]; title: string; children?: React.ReactNode }) {
  return (
    <>
      <nav aria-label="Kelola klinik" className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-1">
        {TABS.map((tab) => (
          <Link
            key={tab.href} href={tab.href} aria-current={tab.href === current ? "page" : undefined}
            className="inline-flex min-h-11 items-center rounded-md px-3 font-semibold whitespace-nowrap text-soft hover:text-ink aria-[current=page]:bg-ink aria-[current=page]:text-white"
          >
            {tab.label}
          </Link>
        ))}
      </nav>
      <h1 className="mt-4 text-3xl font-extrabold tracking-tight">{title}</h1>
      {children && <p className="mt-1 max-w-2xl text-soft">{children}</p>}
    </>
  );
}
