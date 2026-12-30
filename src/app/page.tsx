import Link from "next/link";
import { StartDemo } from "@/components/start-demo";
import { buttonClass } from "@/components/ui/button";

const SAMPLE = [
  { number: "A-007", paper: "bg-paper-pink", place: "Ruang 1", turn: "-rotate-3" },
  { number: "B-012", paper: "bg-paper-yellow", place: "Ruang 2", turn: "rotate-2" },
  { number: "C-003", paper: "bg-paper-green", place: "Ruang 3", turn: "-rotate-1" },
];

export default function HomePage() {
  return (
    <main className="mx-auto grid min-h-dvh max-w-6xl content-center gap-12 px-4 py-10 md:grid-cols-[1.1fr_1fr] md:items-center">
      <div>
        <p className="text-xl font-extrabold tracking-tight">QueueUp</p>
        <h1 className="mt-6 max-w-[16ch] text-4xl leading-[1.08] font-extrabold tracking-tight text-balance sm:text-6xl">
          Ambil nomor dari rumah, datang saat sudah dekat.
        </h1>
        <p className="mt-5 max-w-[46ch] text-lg text-soft">
          Pilih dokter dan sesinya, dapatkan nomor antrean, lalu pantau berapa orang lagi di depan Anda.
        </p>
        <div className="mt-8 flex flex-wrap items-start gap-3">
          <StartDemo />
          <Link href="/daftar" className={buttonClass("quiet")}>Daftar sebagai pasien</Link>
          <Link href="/masuk" className={buttonClass("quiet")}>Masuk</Link>
        </div>
        <p className="mt-4 max-w-[52ch] text-sm text-soft">
          Demo membuat klinik contoh untuk Anda sendiri selama 2 jam. Anda bisa melihatnya sebagai pasien, resepsionis,
          dokter, dan admin. Semua orang di dalamnya fiktif.
        </p>
      </div>
      <div aria-hidden className="flex flex-col items-center">
        {SAMPLE.map((ticket) => (
          <div key={ticket.number} className={`torn -mt-5 w-64 px-6 py-8 first:mt-0 odd:ml-10 ${ticket.paper} ${ticket.turn}`}>
            <p className="text-5xl font-extrabold tracking-tight">{ticket.number}</p>
            <p className="mt-1 font-semibold">{ticket.place}</p>
          </div>
        ))}
      </div>
    </main>
  );
}
