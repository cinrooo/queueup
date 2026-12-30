import { describe, expect, it } from "vitest";
import type { QueueStatus, SessionStatus } from "@/generated/prisma/enums";
import {
  estimateMinutes, formatNumber, isActive, QUEUE_TRANSITIONS, reviewOutcome, SESSION_TRANSITIONS,
} from "@/lib/rules/queue";
import { BLOCK_DURATION, isBlocked, reachesStrikeLimit } from "@/lib/rules/strikes";
import { canPatientCancel, checkBookingTime, daysBetween, isCallGraceOver, wibDate } from "@/lib/rules/time";

const at = (text: string) => new Date(text);
const plus = (date: Date, ms: number) => new Date(date.getTime() + ms);
const HOUR = 3_600_000;
const start = at("2027-01-04T08:00:00+07:00");

describe("batas waktu, tepat di garisnya", () => {
  it.each([
    [-1, null], [0, null], [1, "BOOKING_CLOSED"],
  ])("reservasi online 1 jam sebelum sesi, geser %i ms", (shift, expected) => {
    expect(checkBookingTime(start, plus(start, -1 * HOUR + shift))).toBe(expected);
  });

  it.each([
    [-1, true], [0, true], [1, false],
  ])("pembatalan pasien 2 jam sebelum sesi, geser %i ms", (shift, expected) => {
    expect(canPatientCancel(start, plus(start, -2 * HOUR + shift))).toBe(expected);
  });

  it.each([
    [119_999, false], [120_000, true], [120_001, true],
  ])("panggil ulang setelah %i ms", (elapsed, expected) => {
    expect(isCallGraceOver(start, plus(start, elapsed))).toBe(expected);
  });

  it("jendela 7 hari dihitung per tanggal WIB, juga di sekitar tengah malam", () => {
    const target = at("2027-01-08T23:30:00+07:00");
    expect(checkBookingTime(target, at("2027-01-01T00:00:00+07:00"))).toBeNull();
    // Satu milidetik sebelumnya di WIB masih 31 Desember, walaupun di UTC sama-sama tanggal 31.
    expect(checkBookingTime(target, at("2026-12-31T23:59:59.999+07:00"))).toBe("TOO_FAR");
  });

  it("tanggal WIB berganti pukul 17.00 UTC", () => {
    expect(wibDate(at("2027-01-03T16:59:59.999Z"))).toBe("2027-01-03");
    expect(wibDate(at("2027-01-03T17:00:00Z"))).toBe("2027-01-04");
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
  });
});

describe("tiga kali tidak hadir", () => {
  it.each([
    ["dua catatan", ["2027-01-01"], "2027-01-10", false],
    ["tiga catatan dalam 30 hari", ["2027-01-01", "2027-01-15"], "2027-01-30", true],
    ["catatan pertama sudah lewat jendela", ["2027-01-01", "2027-01-15"], "2027-01-31", false],
    ["tiga catatan pada hari yang sama", ["2027-01-01", "2027-01-01"], "2027-01-01", true],
    ["ditandai belakangan, di tengah", ["2027-01-01", "2027-01-30"], "2027-01-15", true],
    ["ditandai belakangan, di awal", ["2027-01-10", "2027-01-20"], "2027-01-01", true],
    ["tiga catatan lama tidak melibatkan yang baru", ["2027-01-01", "2027-01-02", "2027-01-03"], "2027-03-01", false],
  ] as const)("%s", (_, previous, date, expected) => {
    expect(reachesStrikeLimit(previous, date)).toBe(expected);
  });

  it("blokir berakhir tepat setelah 14 hari", () => {
    const until = plus(start, BLOCK_DURATION);
    expect(BLOCK_DURATION).toBe(14 * 24 * HOUR);
    expect(isBlocked(until, plus(until, -1))).toBe(true);
    expect(isBlocked(until, until)).toBe(false);
    expect(isBlocked(null, start)).toBe(false);
  });
});

describe("perpindahan status", () => {
  it("nomor antrean sama persis dengan dokumen", () => {
    const allowed: [QueueStatus, QueueStatus][] = [
      ["WAITING", "CALLED"], ["CALLED", "WAITING"], ["CALLED", "IN_CONSULTATION"], ["CALLED", "NO_SHOW"],
      ["WAITING", "NO_SHOW"], ["WAITING", "CANCELLED"], ["CALLED", "CANCELLED"], ["IN_CONSULTATION", "COMPLETED"],
    ];
    const actual = Object.entries(QUEUE_TRANSITIONS).flatMap(([from, targets]) => targets.map((to) => [from, to]));
    expect(actual.map(String).toSorted()).toEqual(allowed.map(String).toSorted());
    expect(Object.keys(QUEUE_TRANSITIONS)).toHaveLength(6);
  });

  it("sesi praktik sama persis dengan dokumen", () => {
    const allowed: [SessionStatus, SessionStatus][] = [
      ["OPEN", "REGISTRATION_CLOSED"], ["OPEN", "CANCELLED"],
      ["REGISTRATION_CLOSED", "COMPLETED"], ["REGISTRATION_CLOSED", "CANCELLED"],
    ];
    const actual = Object.entries(SESSION_TRANSITIONS).flatMap(([from, targets]) => targets.map((to) => [from, to]));
    expect(actual.map(String).toSorted()).toEqual(allowed.map(String).toSorted());
    expect(Object.keys(SESSION_TRANSITIONS)).toHaveLength(4);
  });

  it.each([
    ["WAITING", false, "NO_SHOW"], ["WAITING", true, "CANCELLED"], ["CALLED", true, "NO_SHOW"],
    ["IN_CONSULTATION", true, null], ["COMPLETED", true, null],
  ] as const)("peninjauan %s, hadir %s: %s", (status, isPresent, expected) => {
    expect(reviewOutcome({ status, isPresent })).toBe(expected);
  });

  it("mengenali nomor yang masih aktif", () => {
    expect((Object.keys(QUEUE_TRANSITIONS) as QueueStatus[]).filter(isActive)).toEqual(["WAITING", "CALLED", "IN_CONSULTATION"]);
  });
});

describe("tampilan nomor dan perkiraan waktu", () => {
  it("menulis nomor tiga angka", () => {
    expect([formatNumber("A", 1), formatNumber("B", 42), formatNumber("C", 1234)]).toEqual(["A-001", "B-042", "C-1234"]);
  });

  it.each([
    ["memakai durasi bawaan", { ahead: 4, averageMinutes: null, startsAt: start, now: start }, 60],
    ["memakai rata-rata nyata", { ahead: 4, averageMinutes: 7.5, startsAt: start, now: start }, 30],
    ["menambah waktu menuju jam mulai", { ahead: 2, averageMinutes: null, startsAt: start, now: plus(start, -HOUR) }, 90],
    ["dokter terlambat tidak mengurangi", { ahead: 1, averageMinutes: null, startsAt: start, now: plus(start, HOUR) }, 15],
  ])("%s", (_, input, expected) => {
    expect(estimateMinutes({ defaultMinutes: 15, ...input })).toBe(expected);
  });
});
