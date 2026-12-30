"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { nameSchema, phoneSchema } from "@/lib/validation/register";
import type { Actor } from "@/server/policies/authorize";
import type { Tx } from "@/server/services/locks";
import { callNext, checkIn, finishConsultation, markNoShow, recall, skip, startConsultation } from "@/server/services/queue";
import { cancelAppointment, registerWalkIn, searchPatients, type PatientMatch } from "@/server/services/reservations";
import { runAction, type ActionResult } from "./run";

const recordInput = z.object({ recordId: z.uuid() });
const sessionInput = z.object({ sessionId: z.uuid() });

const RECORD_STEPS = {
  checkIn, recall, skip, start: startConsultation, finish: finishConsultation, noShow: markNoShow,
} satisfies Record<string, (tx: Tx, actor: Actor, input: { recordId: string }) => Promise<unknown>>;
export type RecordStep = keyof typeof RECORD_STEPS;

export async function moveQueue(step: RecordStep, recordId: string): Promise<ActionResult> {
  const input = recordInput.extend({ step: z.enum(Object.keys(RECORD_STEPS) as [RecordStep]) });
  const result = await runAction(input, { step, recordId }, async (tx, actor, data) => {
    await RECORD_STEPS[data.step](tx, actor, { recordId: data.recordId });
    return null;
  });
  revalidatePath("/", "layout");
  return result;
}

export async function callNextPatient(sessionId: string): Promise<ActionResult> {
  const result = await runAction(sessionInput, { sessionId }, async (tx, actor, data) => {
    await callNext(tx, actor, data);
    return null;
  });
  revalidatePath("/", "layout");
  return result;
}

const cancelInput = recordInput.extend({
  reason: z.string().trim().min(3, "Tulis alasan pembatalan.").max(200, "Alasan terlalu panjang."),
});

export async function cancelByStaff(input: { recordId: string; reason: string }): Promise<ActionResult> {
  const result = await runAction(cancelInput, input, async (tx, actor, data) => {
    await cancelAppointment(tx, actor, data);
    return null;
  });
  revalidatePath("/", "layout");
  return result;
}

export async function findPatients(query: string): Promise<ActionResult<PatientMatch[]>> {
  return runAction(z.object({ query: z.string().max(80) }), { query }, (tx, actor, data) => searchPatients(tx, actor, data.query));
}

const walkInInput = z.object({
  sessionId: z.uuid("Pilih sesinya."),
  patient: z.union([z.strictObject({ patientId: z.uuid() }), z.strictObject({ name: nameSchema, phone: phoneSchema })], {
    error: "Tulis nama dan nomor telepon yang benar, misalnya 0812 3456 7890.",
  }),
});

export async function addWalkIn(input: z.input<typeof walkInInput>): Promise<ActionResult<{ number: string }>> {
  const result = await runAction(walkInInput, input, async (tx, actor, data) => {
    const { number } = await registerWalkIn(tx, actor, data);
    return { number };
  });
  revalidatePath("/", "layout");
  return result;
}
