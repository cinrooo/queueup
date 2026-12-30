import { z } from "zod";
import { DOCTOR_PHOTOS } from "@/lib/photos";
import { nameSchema, registerSchema } from "./register";

const TEXT = /^[^\p{C}]+$/u;
const id = z.uuid();
const text = (max: number, empty: string) =>
  z.string().trim().min(1, empty).max(max, `Paling panjang ${max} huruf.`).regex(TEXT, "Ada karakter yang tidak didukung.");
const number = (min: number, max: number, message: string) => z.coerce.number(message).int(message).min(min, message).max(max, message);

export const reasonSchema = z.string().trim().min(3, "Tulis alasannya, minimal 3 huruf.").max(200, "Alasan terlalu panjang.");

/** 08:30 menjadi menit sejak tengah malam. */
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Isi jamnya, misalnya 08:00.")
  .transform((value) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3)));

const times = {
  roomId: z.uuid("Pilih ruangannya."),
  startMinute: clock,
  endMinute: clock,
  quota: number(1, 200, "Kuota antara 1 sampai 200."),
};
const inOrder = (value: { startMinute: number; endMinute: number }) => value.startMinute < value.endMinute;
const ORDER = "Jam selesai harus setelah jam mulai.";
export const newScheduleSchema = z.object({
  ...times, doctorId: z.uuid("Pilih dokternya."), dayOfWeek: number(1, 7, "Pilih harinya."), slot: z.enum(["MORNING", "AFTERNOON", "EVENING"], "Pilih sesinya."),
}).refine(inOrder, ORDER);
export const editScheduleSchema = z.object({ ...times, scheduleId: id }).refine(inOrder, ORDER);
export const scheduleIdSchema = z.object({ scheduleId: id });

const doctor = {
  name: nameSchema,
  specializationId: z.uuid("Pilih spesialisasinya."),
  queueLetter: z.string().trim().toUpperCase().regex(/^[A-Z]$/, "Huruf antrean harus satu huruf, A sampai Z."),
  consultMinutes: number(5, 120, "Lama konsultasi antara 5 sampai 120 menit."),
  photo: z.enum(["", ...DOCTOR_PHOTOS.map((photo) => photo.value)], "Pilih foto dari daftar.").transform((value) => value || null),
};
const { email, password } = registerSchema.shape;
export const newDoctorSchema = z.object({ ...doctor, email, password });
export const editDoctorSchema = z.object({ ...doctor, doctorId: id });
export const doctorActiveSchema = z.object({ doctorId: id, active: z.boolean() });

const deskRole = z.enum(["RECEPTIONIST", "ADMIN"], "Pilih perannya.");
export const newStaffSchema = z.object({ name: nameSchema, email, password, role: deskRole, position: text(60, "Isi jabatannya.") });
export const staffRoleSchema = z.object({ userId: id, role: deskRole });
export const accountActiveSchema = z.object({ userId: id, active: z.boolean() });
export const resetPasswordSchema = z.object({ userId: id, password });

const kind = z.enum(["room", "specialization"]);
export const namedSchema = z.object({ kind, id: id.nullable(), name: text(60, "Isi namanya.") });
export const deleteNamedSchema = z.object({ kind, id });
export const serviceSchema = z.object({
  id: id.nullable(), name: text(80, "Isi nama layanannya."),
  description: z.string().trim().max(200, "Keterangan paling panjang 200 huruf.").transform((value) => value || null),
  isActive: z.boolean(),
});
export const hoursSchema = z.object({
  hours: z.array(
    z.object({ dayOfWeek: z.int().min(1).max(7), openMinute: clock, closeMinute: clock })
      .refine((hour) => hour.openMinute < hour.closeMinute, "Jam tutup harus setelah jam buka."),
  ).max(7).refine((hours) => new Set(hours.map((hour) => hour.dayOfWeek)).size === hours.length, "Hari yang sama ditulis dua kali."),
});

export const strikeSchema = z.object({ recordId: id, reason: reasonSchema });
export const capacitySchema = z.object({
  sessionId: id, capacity: number(1, 500, "Kuota antara 1 sampai 500."), reason: reasonSchema, expectedCapacity: z.int(),
});
