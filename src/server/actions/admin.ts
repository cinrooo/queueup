"use server";

import { revalidatePath } from "next/cache";
import type { z } from "zod";
import * as schemas from "@/lib/validation/admin";
import type { Actor } from "@/server/policies/authorize";
import { deleteNamed, saveHours, saveNamed, saveService } from "@/server/services/clinic-data";
import { createDoctor, setDoctorActive, updateDoctor } from "@/server/services/doctors";
import type { Tx } from "@/server/services/locks";
import { createSchedule, deleteSchedule, updateSchedule } from "@/server/services/schedules";
import { setCapacity } from "@/server/services/sessions";
import { changeStaffRole, createStaff, resetPassword, setAccountActive } from "@/server/services/staff";
import { voidStrike } from "@/server/services/strikes";
import { runAction, type ActionResult } from "./run";

type Fields = Record<string, unknown>;
/** Data berisi pesan tambahan untuk admin, atau null. */
export type AdminResult = ActionResult<string | null>;

/** Izinnya diperiksa di layanan masing-masing, sama seperti tindakan lain. */
async function save<S extends z.ZodType>(
  schema: S, input: unknown, work: (tx: Tx, actor: Actor, data: z.infer<S>) => Promise<unknown>, note?: (result: unknown) => string | null,
): Promise<AdminResult> {
  const result = await runAction(schema, input, async (tx, actor, data) => {
    const saved = await work(tx, actor, data);
    return note?.(saved) ?? null;
  });
  revalidatePath("/", "layout");
  return result;
}

const keptNote = (result: unknown) => {
  const { kept } = result as { kept: number };
  return kept ? `${kept} sesi yang sudah punya reservasi tidak diubah. Batalkan sesinya di halaman Jadwal bila memang perlu.` : null;
};

export const addDoctor = async (input: Fields) => save(schemas.newDoctorSchema, input, createDoctor);
export const editDoctor = async (input: Fields) => save(schemas.editDoctorSchema, input, updateDoctor);
export const switchDoctor = async (input: Fields) => save(schemas.doctorActiveSchema, input, setDoctorActive);

export const addSchedule = async (input: Fields) => save(schemas.newScheduleSchema, input, createSchedule);
export const editSchedule = async (input: Fields) => save(schemas.editScheduleSchema, input, updateSchedule, keptNote);
export const removeSchedule = async (input: Fields) => save(schemas.scheduleIdSchema, input, deleteSchedule, keptNote);

export const addStaff = async (input: Fields) => save(schemas.newStaffSchema, input, createStaff);
export const switchStaffRole = async (input: Fields) => save(schemas.staffRoleSchema, input, changeStaffRole);
export const switchAccount = async (input: Fields) => save(schemas.accountActiveSchema, input, setAccountActive);
export const replacePassword = async (input: Fields) => save(schemas.resetPasswordSchema, input, resetPassword);

export const putNamed = async (input: Fields) => save(schemas.namedSchema, input, saveNamed);
export const removeNamed = async (input: Fields) => save(schemas.deleteNamedSchema, input, deleteNamed);
export const putService = async (input: Fields) => save(schemas.serviceSchema, input, saveService);
export const putHours = async (input: Fields) => save(schemas.hoursSchema, input, saveHours);

export const changeCapacity = async (input: Fields) => save(schemas.capacitySchema, input, setCapacity);
export const correctStrike = async (input: Fields) =>
  save(schemas.strikeSchema, input, voidStrike, (result) => (result as { lifted: boolean }).lifted ? "Blokir reservasi online pasien ini ikut dicabut." : null);
