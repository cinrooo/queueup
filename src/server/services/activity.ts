import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { Actor } from "@/server/policies/authorize";
import type { Tx } from "./locks";

/** Pelaku otomatis, misalnya cron. Tidak punya akun. */
export type System = { readonly system: true; readonly clinicId: string };

export function writeLog(
  tx: Tx,
  actor: Actor | System,
  entry: {
    action: string;
    objectType: "queue_record" | "practice_session" | "patient_profile" | "user" | "doctor" | "doctor_schedule" | "room" | "specialization" | "clinic_service" | "clinic_hours";
    objectId: string;
    fromStatus?: string | null;
    toStatus?: string | null;
    reason?: string | null;
    details?: Prisma.InputJsonObject;
  },
) {
  const who = "system" in actor ? {} : { actorUserId: actor.userId, actorRole: actor.role };
  return tx.activityLog.create({ data: { clinicId: actor.clinicId, ...who, ...entry } });
}
