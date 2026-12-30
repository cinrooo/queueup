"use server";

import { z } from "zod";
import { demoTick } from "@/server/services/demo";
import { runAction, type ActionResult } from "./run";

/** Dipanggil setiap 10 detik oleh tab demo yang terbuka. */
export async function tickDemo(tabId: string): Promise<ActionResult<{ driving: boolean; step: string | null }>> {
  return runAction(z.object({ tabId: z.uuid() }), { tabId }, (tx, actor, data) => demoTick(tx, actor, data.tabId));
}
