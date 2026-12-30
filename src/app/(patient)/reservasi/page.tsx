import type { Metadata } from "next";
import Link from "next/link";
import { DoctorPhoto } from "@/components/doctor-photo";
import { Shell } from "@/components/shell";
import { Notice } from "@/components/ui/notice";
import { DAY_NAMES, formatDay, formatMinute, formatRange, SLOT_LABEL } from "@/lib/format";
import { paperFor } from "@/lib/paper";
import { requirePageRole } from "@/server/auth/page-guard";
import { getDb } from "@/server/db";
import { getBookingBlock, getClinicInfo, listSessions, type SessionOption } from "@/server/queries/patient";

export const metadata: Metadata = { title: "Buat reservasi" };

const PROBLEM: Record<NonNullable<SessionOption["problem"]>, string> = {
  SESSION_NOT_OPEN: "Tidak menerima pasien",
  SESSION_FULL: "Penuh",
  BOOKING_CLOSED: "Reservasi online ditutup, datang ke loket",
  TOO_FAR: "Belum dibuka",
};

export default async function SessionsPage() {
  const actor = await requirePageRole("PATIENT");
  const db = getDb();
  const [{ sessions }, blockedUntil, clinic] = await Promise.all([
    listSessions(db, actor), getBookingBlock(db, actor), getClinicInfo(db, actor),
  ]);
  const doctors = Map.groupBy(sessions, (session) => session.doctorId);

  return (
    <Shell actor={actor} current="/reservasi">
      <h1 className="text-3xl font-extrabold tracking-tight">Pilih dokter dan sesi</h1>
      <p className="mt-1 text-soft">Reservasi bisa untuk hari ini sampai 7 hari ke depan, paling lambat 1 jam sebelum sesi.</p>
      {blockedUntil && (
        <div className="mt-4 max-w-2xl">
          <Notice tone="problem">Reservasi online ditutup untuk akun ini sampai {formatDay(blockedUntil)}. Silakan daftar langsung di loket.</Notice>
        </div>
      )}
      {doctors.size === 0 && <p className="mt-8 text-lg">Belum ada sesi dokter dalam 7 hari ke depan.</p>}
      <div className="mt-6 grid items-start gap-6 lg:grid-cols-2">
        {[...doctors.values()].map((options) => {
          const doctor = options[0]!;
          return (
            <section key={doctor.doctorId} aria-labelledby={doctor.doctorId} className="bg-white">
              <div className={`flex items-center gap-4 px-5 py-4 ${paperFor(doctor.letter)}`}>
                <DoctorPhoto photo={doctor.doctorPhoto} letter={doctor.letter} size="large" />
                <div>
                  <h2 id={doctor.doctorId} className="text-xl leading-tight font-extrabold">{doctor.doctorName}</h2>
                  <p>{doctor.specialization}</p>
                </div>
              </div>
              <ul className="divide-y divide-line">
                {options.map((session) => (
                  <li key={session.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3.5">
                    <div>
                      <p className="font-semibold">{formatDay(session.startsAt)}, {SLOT_LABEL[session.slot].toLowerCase()}</p>
                      <p className="text-soft">{formatRange(session.startsAt, session.endsAt)}</p>
                    </div>
                    {session.myNumber ? (
                      <Link href="/dashboard" className="font-semibold underline">Nomor Anda {session.myNumber}</Link>
                    ) : session.problem || blockedUntil ? (
                      <p className="text-soft">{session.problem ? PROBLEM[session.problem] : "Daftar di loket"}</p>
                    ) : (
                      <Link
                        href={`/reservasi/${session.id}`}
                        className="inline-flex min-h-11 items-center rounded-md border border-ink/35 px-4 font-semibold hover:border-ink"
                      >
                        <span>Pilih<span className="sr-only"> {doctor.doctorName}, {formatDay(session.startsAt)}</span>, sisa {session.seatsLeft}</span>
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      {(clinic.hours.length > 0 || clinic.services.length > 0) && (
        <div className="mt-8 grid items-start gap-6 lg:grid-cols-2">
          {clinic.hours.length > 0 && (
            <section aria-labelledby="jam-buka">
              <h2 id="jam-buka" className="mb-2 text-xl font-extrabold">Jam buka klinik</h2>
              <dl className="grid max-w-sm grid-cols-[auto_1fr] gap-x-6 gap-y-1">
                {DAY_NAMES.map((day, index) => {
                  const hour = clinic.hours.find((item) => item.dayOfWeek === index + 1);
                  return (
                    <div key={day} className="contents">
                      <dt>{day}</dt>
                      <dd className="font-semibold">{hour ? `${formatMinute(hour.openMinute)} sampai ${formatMinute(hour.closeMinute)} WIB` : "Tutup"}</dd>
                    </div>
                  );
                })}
              </dl>
            </section>
          )}
          {clinic.services.length > 0 && (
            <section aria-labelledby="layanan">
              <h2 id="layanan" className="mb-2 text-xl font-extrabold">Layanan</h2>
              <ul className="space-y-2">
                {clinic.services.map((service) => (
                  <li key={service.id}><strong>{service.name}</strong>{service.description && <span className="block text-soft">{service.description}</span>}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Shell>
  );
}
