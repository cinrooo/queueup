import { describe, expect, it } from "vitest";
import { toCsv } from "@/lib/csv";
import { isDoctorPhoto } from "@/lib/photos";
import { byPeriod, granularityFor, summarize, type SessionTally } from "@/lib/rules/report";
import { editDoctorSchema, editScheduleSchema, hoursSchema, namedSchema } from "@/lib/validation/admin";
import { parseReportFilter } from "@/lib/validation/report";

const tally = (over: Partial<SessionTally> = {}): SessionTally => ({
  sessionId: "s", date: "2027-01-04", slot: "MORNING", status: "COMPLETED", startsAt: new Date(0), endsAt: new Date(1),
  doctorId: "d", doctorName: "dr. Fiktif", letter: "A", room: "Ruang 1", started: true, capacity: 10, booked: 5,
  numbers: 0, online: 0, walkIn: 0, completed: 0, noShow: 0, corrected: 0, cancelledByPatient: 0, cancelledByClinic: 0, active: 0,
  waitMinutes: 0, waitCount: 0, consultMinutes: 0, consultCount: 0, ...over,
});

describe("ringkasan laporan", () => {
  it("menghitung persentase dari jumlah, bukan rata-rata persentase per sesi", () => {
    const total = summarize([
      tally({ completed: 1, noShow: 1, capacity: 2, booked: 2 }),
      tally({ completed: 18, noShow: 0, capacity: 38, booked: 18 }),
    ]);
    expect(total.noShowRate).toBeCloseTo(1 / 20);
    expect(total.attendanceRate).toBeCloseTo(19 / 20);
    expect(total.capacityRate).toBeCloseTo(20 / 40);
  });

  it("menulis kosong bila belum ada data, bukan nol persen", () => {
    expect(summarize([])).toMatchObject({ numbers: 0, noShowRate: null, capacityRate: null, averageWait: null, averageConsult: null });
  });

  it("sesi yang dibatalkan atau belum mulai tidak masuk hitungan kapasitas", () => {
    const total = summarize([tally(), tally({ status: "CANCELLED" }), tally({ started: false, status: "OPEN" })]);
    expect(total).toMatchObject({ capacity: 10, used: 5, sessions: 3, cancelledSessions: 1 });
  });

  it("rata-rata tunggu berbobot jumlah pasien", () => {
    expect(summarize([tally({ waitMinutes: 10, waitCount: 1 }), tally({ waitMinutes: 60, waitCount: 9 })]).averageWait).toBe(7);
  });
});

describe("pembagian periode", () => {
  it.each([["2027-01-01", "2027-01-31", "day"], ["2027-01-01", "2027-02-01", "week"], ["2027-01-01", "2027-04-30", "week"], ["2027-01-01", "2027-05-01", "month"]] as const)(
    "%s sampai %s memakai %s", (from, to, by) => expect(granularityFor(from, to)).toBe(by));

  it("menampilkan hari kosong dan tidak kehilangan satu pun nomor", () => {
    const rows = [tally({ date: "2027-01-01", numbers: 3 }), tally({ date: "2027-01-03", numbers: 4 })];
    expect(byPeriod(rows, "2027-01-01", "2027-01-03").map((p) => p.summary.numbers)).toEqual([3, 0, 4]);
  });

  it.each([["2027-01-06", "2027-03-17"], ["2026-12-15", "2027-11-02"], ["2028-01-31", "2028-12-31"]])("periode %s sampai %s menyambung tanpa celah", (from, to) => {
    const rows = [tally({ date: from, numbers: 1 }), tally({ date: to, numbers: 2 })];
    const periods = byPeriod(rows, from, to);
    expect(periods[0]!.from).toBe(from);
    expect(periods.at(-1)!.to).toBe(to);
    expect(periods.reduce((sum, p) => sum + p.summary.numbers, 0)).toBe(3);
    for (let i = 1; i < periods.length; i++) {
      expect(Date.parse(periods[i]!.from) - Date.parse(periods[i - 1]!.to)).toBe(86_400_000);
    }
  });
});

describe("filter laporan", () => {
  const today = "2027-02-10";
  it("tanpa isian: 30 hari terakhir", () => {
    expect(parseReportFilter({}, today)).toEqual({ filter: { from: "2027-01-12", to: today, doctorId: null, slot: null }, problem: null });
  });
  it.each([
    [{ dari: "2027-02-30" }], [{ dari: "kemarin" }], [{ dari: "2027-02-11", sampai: "2027-02-10" }], [{ dari: "2025-01-01", sampai: "2027-01-01" }],
    [{ dokter: "1 OR 1=1" }], [{ sesi: "MALAM" }], [{ dari: "0001-01-01", sampai: "0001-01-02" }],
  ])("isian tidak sah %j kembali ke bawaan bersama alasannya", (params) => {
    const { filter, problem } = parseReportFilter(params, today);
    expect(problem).toBeTruthy();
    expect(filter).toEqual({ from: "2027-01-12", to: today, doctorId: null, slot: null });
  });
  it("isian berulang diabaikan", () => {
    expect(parseReportFilter({ sesi: ["MORNING", "EVENING"] }, today).filter.slot).toBeNull();
  });
});

describe("berkas CSV", () => {
  it.each(["=1+1", "+62", "-2+3", "@SUM(A1)", "\t=1", " =1", "\r=1"])("teks %j tidak dijalankan sebagai rumus", (value) => {
    expect(toCsv([[value]]).replace("\uFEFF", "").replace(/^"/, "")).toMatch(/^'/);
  });
  it("angka negatif, desimal, kosong, dan tanda kutip", () => {
    expect(toCsv([[-1.5, null, 'dr. "A"; B', "biasa"]])).toBe('\uFEFF-1,5;;"dr. ""A""; B";biasa\r\n');
  });
});

describe("isian admin", () => {
  const id = "0b0c2f3e-6f0f-4c43-9d6d-1f2f6f0e9a11";
  const schedule = { scheduleId: id, roomId: id, startMinute: "08:00", endMinute: "11:30", quota: "12" };
  it("jam menjadi menit", () => {
    expect(editScheduleSchema.parse(schedule)).toMatchObject({ startMinute: 480, endMinute: 690, quota: 12 });
  });
  it.each([{ endMinute: "08:00" }, { startMinute: "24:00" }, { startMinute: "8" }, { quota: "0" }, { quota: "1.5" }, { quota: "" }, { quota: "1e9" }])("menolak jadwal %j", (over) => {
    expect(editScheduleSchema.safeParse({ ...schedule, ...over }).success).toBe(false);
  });
  const doctor = { doctorId: id, name: "dr. Fiktif", specializationId: id, queueLetter: "c", consultMinutes: "15", photo: "" };
  it("dokter: huruf dirapikan, foto hanya dari daftar", () => {
    expect(editDoctorSchema.parse(doctor)).toMatchObject({ queueLetter: "C", photo: null });
    for (const photo of ["https://jahat.test/x.png", "/foto/../secret", "javascript:alert(1)"]) {
      expect(editDoctorSchema.safeParse({ ...doctor, photo }).success).toBe(false);
      expect(isDoctorPhoto(photo)).toBe(false);
    }
  });
  it("kolom tambahan dari browser dibuang", () => {
    expect(editDoctorSchema.parse({ ...doctor, clinicId: id, role: "ADMIN" })).not.toHaveProperty("clinicId");
    expect(namedSchema.safeParse({ kind: "users", id: null, name: "x" }).success).toBe(false);
  });
  it("jam buka: urutannya benar dan harinya tidak dobel", () => {
    const hour = { dayOfWeek: 1, openMinute: "08:00", closeMinute: "17:00" };
    expect(hoursSchema.safeParse({ hours: [hour] }).success).toBe(true);
    expect(hoursSchema.safeParse({ hours: [hour, hour] }).success).toBe(false);
    expect(hoursSchema.safeParse({ hours: [{ ...hour, closeMinute: "07:00" }] }).success).toBe(false);
  });
});
