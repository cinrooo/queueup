"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { bookOnline, cancelAppointment } from "@/server/services/reservations";
import { runAction, type ActionResult } from "./run";

const sessionInput = z.object({ sessionId: z.uuid() });
const recordInput = z.object({ recordId: z.uuid() });

export async function bookSession(input: { sessionId: string }): Promise<ActionResult<{ number: string }>> {
  const result = await runAction(sessionInput, input, async (tx, actor, data) => {
    const { number } = await bookOnline(tx, actor, data);
    return { number };
  });
  revalidatePath("/", "layout");
  return result;
}

export async function cancelOwn(input: { recordId: string }): Promise<ActionResult> {
  // Alasan tidak diterima dari pasien. Staf memakai tindakan lain yang mewajibkannya.
  const result = await runAction(recordInput, input, async (tx, actor, data) => {
    await cancelAppointment(tx, actor, data);
    return null;
  });
  revalidatePath("/", "layout");
  return result;
}
