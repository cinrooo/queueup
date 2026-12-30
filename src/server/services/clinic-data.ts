import "server-only";
import { authorize, type Actor } from "@/server/policies/authorize";
import { writeLog } from "./activity";
import { explainConflicts } from "./conflicts";
import { RuleError } from "./errors";
import type { Tx } from "./locks";

const manage = (actor: Actor) => authorize(actor, "clinic.manage", { clinicId: actor.clinicId });

export type NamedKind = "room" | "specialization";

/** Ruangan dan spesialisasi: hanya nama, dan boleh dihapus selama belum pernah dipakai. */
export async function saveNamed(tx: Tx, actor: Actor, input: { kind: NamedKind; id: string | null; name: string }) {
  manage(actor);
  const { kind, id, name } = input;
  const where = { id: id ?? "", clinicId: actor.clinicId };
  const old = id && (kind === "room" ? await tx.room.findFirst({ where }) : await tx.specialization.findFirst({ where }));
  if (id && !old) throw new RuleError("NOT_FOUND");
  const saved = await explainConflicts<{ id: string }>(() => {
    const data = { clinicId: actor.clinicId, name };
    if (kind === "room") return id ? tx.room.update({ where: { id }, data }) : tx.room.create({ data });
    return id ? tx.specialization.update({ where: { id }, data }) : tx.specialization.create({ data });
  });
  await writeLog(tx, actor, {
    action: `${kind}.${id ? "update" : "create"}`, objectType: kind, objectId: saved.id,
    details: old ? { from: old.name, to: name } : { to: name },
  });
}

export async function deleteNamed(tx: Tx, actor: Actor, input: { kind: NamedKind; id: string }) {
  manage(actor);
  const { kind, id } = input;
  const where = { id, clinicId: actor.clinicId };
  const old = kind === "room" ? await tx.room.findFirst({ where }) : await tx.specialization.findFirst({ where });
  if (!old) throw new RuleError("NOT_FOUND");
  await explainConflicts<unknown>(() => (kind === "room" ? tx.room.delete({ where: { id } }) : tx.specialization.delete({ where: { id } })));
  await writeLog(tx, actor, { action: `${kind}.delete`, objectType: kind, objectId: id, details: { from: old.name } });
}

export async function saveService(
  tx: Tx,
  actor: Actor,
  input: { id: string | null; name: string; description: string | null; isActive: boolean },
) {
  manage(actor);
  const { id, ...data } = input;
  if (id && !(await tx.clinicService.findFirst({ where: { id, clinicId: actor.clinicId } }))) throw new RuleError("NOT_FOUND");
  const saved = await explainConflicts(() =>
    id
      ? tx.clinicService.update({ where: { id }, data })
      : tx.clinicService.create({ data: { ...data, clinicId: actor.clinicId } }));
  await writeLog(tx, actor, {
    action: id ? "clinic_service.update" : "clinic_service.create", objectType: "clinic_service", objectId: saved.id,
    details: { name: data.name, isActive: data.isActive },
  });
}

export type OpeningHours = { dayOfWeek: number; openMinute: number; closeMinute: number };

/** Menyimpan jam buka satu minggu sekaligus. Hari yang tidak disebut berarti tutup. */
export async function saveHours(tx: Tx, actor: Actor, input: { hours: OpeningHours[] }) {
  manage(actor);
  await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${actor.clinicId}::uuid FOR NO KEY UPDATE`;
  await tx.clinicHour.deleteMany({ where: { clinicId: actor.clinicId } });
  await tx.clinicHour.createMany({ data: input.hours.map((hour) => ({ ...hour, clinicId: actor.clinicId })) });
  await writeLog(tx, actor, {
    action: "clinic_hours.update", objectType: "clinic_hours", objectId: actor.clinicId, details: { days: input.hours.length },
  });
}
