"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  addQuota, cancelSession, closeRegistration, completeSession, declineLeave, requestLeave, reviewRecord,
} from "@/server/services/sessions";
import { runAction, type ActionResult } from "./run";

const session = z.object({ sessionId: z.uuid() });
const reason = z.string().trim().min(3, "Tulis alasannya, minimal 3 huruf.").max(200, "Alasan terlalu panjang.");
const withReason = session.extend({ reason });

const done = <T>(result: T): T => {
  revalidatePath("/", "layout");
  return result;
};

const quotaInput = withReason.extend({
  amount: z.coerce.number("Tulis jumlahnya dengan angka.").int("Tulis angka bulat.").min(1, "Tambah minimal 1 tempat.").max(20, "Paling banyak 20 tempat sekali tambah."),
  expectedCapacity: z.int(),
});

export async function addSessionQuota(input: {
  sessionId: string; amount: string; reason: string; expectedCapacity: number;
}): Promise<ActionResult> {
  return done(await runAction(quotaInput, input, async (tx, actor, data) => {
    await addQuota(tx, actor, data);
    return null;
  }));
}

export async function closeSessionRegistration(sessionId: string): Promise<ActionResult> {
  return done(await runAction(session, { sessionId }, async (tx, actor, data) => {
    await closeRegistration(tx, actor, data);
    return null;
  }));
}

const reviewInput = z.object({ recordId: z.uuid(), expected: z.enum(["NO_SHOW", "CANCELLED"]) });

export async function reviewNumber(input: z.input<typeof reviewInput>): Promise<ActionResult> {
  return done(await runAction(reviewInput, input, async (tx, actor, data) => {
    await reviewRecord(tx, actor, data);
    return null;
  }));
}

export async function finishSession(sessionId: string): Promise<ActionResult> {
  return done(await runAction(session, { sessionId }, async (tx, actor, data) => {
    await completeSession(tx, actor, data);
    return null;
  }));
}

export async function cancelWholeSession(input: { sessionId: string; reason: string }): Promise<ActionResult> {
  return done(await runAction(withReason, input, async (tx, actor, data) => {
    await cancelSession(tx, actor, data);
    return null;
  }));
}

export async function askLeave(input: { sessionId: string; reason: string }): Promise<ActionResult> {
  return done(await runAction(withReason, input, async (tx, actor, data) => {
    await requestLeave(tx, actor, data);
    return null;
  }));
}

export async function declineLeaveRequest(input: { sessionId: string; reason: string }): Promise<ActionResult> {
  return done(await runAction(withReason, input, async (tx, actor, data) => {
    await declineLeave(tx, actor, data);
    return null;
  }));
}
