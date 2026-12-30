import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { z } from "zod";
import { ruleMessage } from "@/lib/messages";
import { LOGIN_PATH } from "@/lib/roles";
import { requireActor } from "@/server/auth/actor";
import { getAuth } from "@/server/auth/auth";
import { AccessError } from "@/server/auth/errors";
import { getDb } from "@/server/db";
import type { Actor } from "@/server/policies/authorize";
import { RuleError } from "@/server/services/errors";
import type { Tx } from "@/server/services/locks";

export type ActionResult<T = null> = { ok: true; data: T } | { ok: false; message: string };

/**
 * Pintu masuk semua perubahan dari browser. Urutannya selalu sama: login sah, isian sah,
 * lalu layanan di dalam satu transaksi. Izin dan aturan bisnis diperiksa layanannya.
 */
export async function runAction<S extends z.ZodType, T>(
  schema: S,
  input: unknown,
  work: (tx: Tx, actor: Actor, data: z.infer<S>) => Promise<T>,
): Promise<ActionResult<T>> {
  const requestHeaders = await headers();
  let denied: string;
  try {
    const db = getDb();
    const actor = await requireActor({ auth: getAuth(), db }, requestHeaders);
    const parsed = schema.safeParse(input);
    if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Periksa isian." };
    return { ok: true, data: await db.$transaction((tx) => work(tx, actor, parsed.data)) };
  } catch (error) {
    if (error instanceof RuleError) return { ok: false, message: ruleMessage(error.code, error.details) };
    if (!(error instanceof AccessError)) {
      console.error(error);
      return { ok: false, message: ruleMessage("") };
    }
    if (error.code === "FORBIDDEN") return { ok: false, message: "Akun ini tidak punya izin untuk tindakan itu." };
    denied = error.code;
  }
  redirect(`${LOGIN_PATH}?alasan=${denied.toLowerCase()}`);
}
