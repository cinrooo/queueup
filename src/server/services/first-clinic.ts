import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { createAccount } from "./accounts";
import { explainConflicts } from "./conflicts";

/** QueueUp melayani satu klinik, jadi perintah ini menolak bila klinik utamanya sudah ada. */
export async function createClinicWithAdmin(
  db: PrismaClient,
  input: { clinicName: string; name: string; email: string; password: string },
) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('queueup_klinik_utama'))`;
    if (await tx.clinic.count({ where: { demoExpiresAt: null } })) throw new Error("Klinik utama sudah ada, tidak ada yang diubah.");
    const { id: clinicId } = await tx.clinic.create({ data: { name: input.clinicName } });
    const user = await explainConflicts(() =>
      createAccount(tx, { clinicId, name: input.name, email: input.email, password: input.password, role: "ADMIN" }));
    await tx.clinicStaff.create({ data: { clinicId, userId: user.id, position: "Admin" } });
    return clinicId;
  });
}
