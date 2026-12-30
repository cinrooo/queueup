"use client";

import { Search } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { formatDay } from "@/lib/format";
import { addWalkIn, findPatients } from "@/server/actions/reception";
import type { PatientMatch } from "@/server/services/reservations";
import { Button } from "../ui/button";
import { Field, inputClass } from "../ui/field";
import { Notice } from "../ui/notice";
import { useStep } from "./use-step";

export type WalkInSession = { id: string; label: string };

/** Profil yang sudah ada dicari lebih dulu, supaya riwayat pasien tidak terpecah. */
export function WalkIn({ sessions }: { sessions: WalkInSession[] }) {
  const { error, pending, run } = useStep();
  const [sessionId, setSessionId] = useState(sessions[0]?.id ?? "");
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<PatientMatch[] | null>(null);
  const [issued, setIssued] = useState<string | null>(null);

  // Sesi yang tadi dipilih bisa saja baru ditutup.
  const chosen = sessions.some((session) => session.id === sessionId) ? sessionId : (sessions[0]?.id ?? "");

  useEffect(() => {
    if (query.trim().length < 2) return;
    let active = true;
    const timer = setTimeout(async () => {
      const result = await findPatients(query).catch(() => null);
      if (active) setMatches(result?.ok ? result.data : []);
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query]);

  function register(patient: { patientId: string } | { name: string; phone: string }, onDone: () => void) {
    setIssued(null);
    run(async () => {
      const result = await addWalkIn({ sessionId: chosen, patient });
      if (result.ok) setIssued(result.data.number);
      return result;
    }, onDone);
  }

  function submitNew(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    register({ name: String(data.get("walkin-name")), phone: String(data.get("walkin-phone")) }, () => {
      form.reset();
      setQuery("");
      setMatches(null);
    });
  }

  if (sessions.length === 0) return <p className="text-soft">Tidak ada sesi yang masih menerima pasien hari ini.</p>;
  const searching = query.trim().length >= 2;
  return (
    <div className="space-y-5">
      <div>
        <label htmlFor="walkin-session" className="mb-1 block font-semibold">Sesi</label>
        <select id="walkin-session" value={chosen} onChange={(event) => setSessionId(event.target.value)} className={inputClass}>
          {sessions.map((session) => <option key={session.id} value={session.id}>{session.label}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="walkin-search" className="mb-1 block font-semibold">Cari pasien lama</label>
        <div className="relative">
          <Search aria-hidden className="absolute top-3.5 left-3 size-5 text-soft" />
          <input id="walkin-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Nama atau nomor telepon" autoComplete="off" className={`${inputClass} pl-10`} />
        </div>
        {searching && matches && (
          <ul className="mt-2 divide-y divide-line border border-line bg-white" aria-label="Hasil pencarian">
            {matches.length === 0 && <li className="px-3 py-3 text-soft">Tidak ditemukan. Isi data pasien baru di bawah.</li>}
            {matches.map((match) => (
              <li key={match.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span>
                  <span className="block font-semibold">{match.name}</span>
                  <span className="block text-sm text-soft">{match.phone}</span>
                  {match.blockedUntil && (
                    <span className="block text-sm text-danger">Reservasi online ditutup sampai {formatDay(match.blockedUntil)}. Tetap bisa didaftarkan di sini.</span>
                  )}
                </span>
                <Button variant="quiet" disabled={pending} aria-label={`Daftarkan ${match.name}`} onClick={() => register({ patientId: match.id }, () => { setQuery(""); setMatches(null); })}>
                  Daftarkan
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <form onSubmit={submitNew} className="space-y-3 border-t border-line pt-4">
        <p className="font-semibold">Pasien baru</p>
        <Field id="walkin-name" label="Nama" autoComplete="off" required maxLength={80} />
        <Field id="walkin-phone" label="Nomor telepon" type="tel" autoComplete="off" required />
        <Button type="submit" disabled={pending} className="w-full">Daftarkan pasien baru</Button>
      </form>
      {error && <Notice tone="problem">{error}</Notice>}
      {issued && <Notice tone="good">Nomor <strong className="text-xl">{issued}</strong> sudah dibuat. Pasien tercatat hadir.</Notice>}
    </div>
  );
}
