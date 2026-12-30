import { z } from "zod";
import { daysBetween, shiftDate } from "@/lib/rules/time";

export const REPORT_MAX_DAYS = 366;
const DEFAULT_DAYS = 30;

export type ReportFilter = { from: string; to: string; doctorId: string | null; slot: "MORNING" | "AFTERNOON" | "EVENING" | null };
type Params = Record<string, string | string[] | undefined>;

const schema = z.object({
  from: z.iso.date("Tanggal awal tidak sah."),
  to: z.iso.date("Tanggal akhir tidak sah."),
  doctorId: z.uuid("Dokter tidak dikenal.").nullable(),
  slot: z.enum(["MORNING", "AFTERNOON", "EVENING"], "Sesi tidak dikenal.").nullable(),
})
  .refine((value) => value.from <= value.to, "Tanggal awal harus sebelum tanggal akhir.")
  .refine((value) => daysBetween(value.from, value.to) < REPORT_MAX_DAYS, `Rentang paling panjang ${REPORT_MAX_DAYS} hari.`)
  .refine((value) => value.from >= "2020-01-01" && value.to < "2100-01-01", "Tahunnya di luar jangkauan.");

/** Isian dari alamat halaman. Bila tidak sah, laporan bawaan tetap tampil bersama alasannya. */
export function parseReportFilter(params: Params, today: string): { filter: ReportFilter; problem: string | null } {
  const fallback: ReportFilter = { from: shiftDate(today, 1 - DEFAULT_DAYS), to: today, doctorId: null, slot: null };
  const text = (key: string) => {
    const value = params[key];
    return typeof value === "string" && value !== "" ? value : null;
  };
  const parsed = schema.safeParse({
    from: text("dari") ?? fallback.from, to: text("sampai") ?? fallback.to, doctorId: text("dokter"), slot: text("sesi"),
  });
  return parsed.success ? { filter: parsed.data, problem: null } : { filter: fallback, problem: parsed.error.issues[0]!.message };
}
