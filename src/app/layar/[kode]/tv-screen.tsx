"use client";

import { Volume2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { LIVE_LABEL, useLive } from "@/components/live";
import { playChime } from "@/lib/chime";
import { formatClock } from "@/lib/format";
import { paperFor } from "@/lib/paper";
import type { TvData, TvRow } from "@/server/queries/tv";

const ANNOUNCE_MS = 6_000;
const ignore = () => {};
type Call = NonNullable<TvRow["current"]> & Pick<TvRow, "letter" | "room">;

const callsIn = (data: TvData): Call[] => data.rows.flatMap((row) => (row.current ? [{ ...row.current, letter: row.letter, room: row.room }] : []));

export function TvScreen({ code, initial }: { code: string; initial: TvData }) {
  const [data, setData] = useState(initial);
  const [state, setState] = useState<"ok" | "offline" | "ended">("ok");
  const [sound, setSound] = useState(false);
  const [queue, setQueue] = useState<Call[]>([]);
  const [clock, setClock] = useState<string | null>(null);
  const seen = useRef(new Set(callsIn(initial).map((call) => call.callKey)));
  const audio = useRef<AudioContext | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/layar/${encodeURIComponent(code)}`, { cache: "no-store" });
      if (response.status === 404) return setState("ended");
      if (!response.ok) throw new Error();
      const next = (await response.json()) as TvData;
      const fresh = callsIn(next).filter((call) => !seen.current.has(call.callKey));
      fresh.forEach((call) => seen.current.add(call.callKey));
      if (fresh.length) setQueue((current) => [...current, ...fresh]);
      setData(next);
      setState("ok");
    } catch {
      setState("offline");
    }
  }, [code]);

  const live = useLive({ source: `/api/layar/${encodeURIComponent(code)}/realtime`, onChange: state === "ended" ? ignore : load });

  // Jam server ditambah waktu yang berlalu sejak data diterima, jadi jam TV yang salah tidak berpengaruh.
  useEffect(() => {
    const received = performance.now();
    const show = () => setClock(formatClock(new Date(data.now + performance.now() - received)));
    const first = setTimeout(show, 0);
    const timer = setInterval(show, 1000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [data.now]);

  // Panggilan yang hampir bersamaan ditampilkan bergiliran.
  const announcing = queue[0];
  useEffect(() => {
    if (!announcing) return;
    if (audio.current) playChime(audio.current);
    const timer = setTimeout(() => setQueue((current) => current.slice(1)), ANNOUNCE_MS);
    return () => clearTimeout(timer);
  }, [announcing]);

  function enableSound() {
    audio.current = new AudioContext();
    playChime(audio.current);
    setSound(true);
  }

  if (state === "ended") {
    return (
      <main className="grid min-h-dvh place-content-center bg-ink p-8 text-center text-white">
        <p className="text-4xl font-extrabold">Layar ini sudah tidak berlaku</p>
        <p className="mt-3 text-xl">Buka lagi alamat layar dari halaman loket.</p>
      </main>
    );
  }

  return (
    <main className="relative flex min-h-dvh flex-col bg-ink p-[2.5vw] text-white">
      <header className="flex items-baseline justify-between gap-6 pb-[2vw]">
        <h1 className="text-[clamp(1.4rem,2.6vw,3rem)] font-extrabold">{data.clinicName}</h1>
        <p className="text-[clamp(1.4rem,2.6vw,3rem)] font-extrabold">{clock ?? ""}</p>
      </header>
      {data.rows.length === 0 ? (
        <p className="m-auto text-[clamp(1.5rem,4vw,4rem)] font-extrabold">Belum ada sesi praktik</p>
      ) : (
        <ul className="grid flex-1 auto-rows-fr gap-[1.6vw]">
          {data.rows.map((row) => (
            <li key={row.letter} className={`torn grid content-center gap-x-[3vw] gap-y-3 px-[3vw] py-[2.4vw] text-ink md:grid-cols-[1.5fr_1fr] md:items-center ${paperFor(row.letter)}`}>
              <div>
                <p className="text-[clamp(1.1rem,2.4vw,2.8rem)] font-semibold">{row.room}</p>
                {row.current ? (
                  <>
                    <p className="text-[clamp(4rem,13vw,15rem)] leading-[0.95] font-extrabold tracking-normal">{row.current.number}</p>
                    <p className="text-[clamp(1.3rem,3vw,3.6rem)] font-semibold">
                      {row.current.firstName}, {row.current.status === "CALLED" ? "silakan masuk" : "sedang konsultasi"}
                    </p>
                  </>
                ) : (
                  <p className="text-[clamp(2rem,5vw,6rem)] leading-tight font-extrabold">Belum ada panggilan</p>
                )}
              </div>
              <div className="border-ink/40 md:border-l-4 md:border-dashed md:pl-[2.5vw]">
                <p className="text-[clamp(1rem,1.8vw,2rem)]">Berikutnya</p>
                <p className="text-[clamp(1.5rem,3.4vw,4rem)] leading-tight font-extrabold">{row.next.length ? row.next.join("  ") : "Kosong"}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      <footer className="flex flex-wrap items-center justify-between gap-4 pt-[1.6vw] text-[clamp(1rem,1.5vw,1.6rem)]">
        <p role="status">{state === "offline" ? "Koneksi terputus. Mencoba lagi..." : `${data.waiting} pasien hadir sedang menunggu`}</p>
        <p data-live={live}>{sound && "Suara aktif. "}{LIVE_LABEL[live]}</p>
      </footer>

      {announcing && (
        <div role="alert" aria-label="Panggilan" className={`absolute inset-0 grid place-content-center p-6 text-center text-ink ${paperFor(announcing.letter)}`}>
          <p className="text-[clamp(1.6rem,4vw,5rem)] font-semibold">Nomor antrean</p>
          <p className="text-[clamp(5rem,24vw,28rem)] leading-[0.9] font-extrabold tracking-normal">{announcing.number}</p>
          <p className="mt-[2vw] text-[clamp(1.8rem,5vw,6rem)] font-extrabold">{announcing.firstName}, {announcing.room}</p>
        </div>
      )}
      {!sound && (
        <button type="button" onClick={enableSound} className="absolute inset-x-[2.5vw] bottom-[2.5vw] flex min-h-24 items-center justify-center gap-4 rounded-md bg-white text-[clamp(1.5rem,3vw,3rem)] font-extrabold text-ink shadow-2xl">
          <Volume2 aria-hidden className="size-[1.2em]" /> Aktifkan suara
        </button>
      )}
    </main>
  );
}
