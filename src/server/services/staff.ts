import "server-only";
import { hashPassword } from "better-auth/crypto";
import type { UserRole } from "@/generated/prisma/client";
import { clearLoginAttempts } from "@/server/auth/login-attempts";
import { authorize, type Actor } from "@/server/policies/authorize";
import { createAccount } from "./accounts";
import { writeLog } from "./activity";
import { explainConflicts } from "./conflicts";
import { RuleError } from "./errors";
import type { Tx } from "./locks";

export type DeskRole = Extract<UserRole, "RECEPTIONIST" | "ADMIN">;

/**
 * Akun di demo tidak boleh dikelola: email bersifat unik di seluruh aplikasi, jadi pengunjung
 * demo bisa menduduki email orang lain, dan kata sandi buatannya bisa dipakai masuk.
 */
export async function requireRealClinic(tx: Tx, actor: Actor) {
  const clinic = await tx.clinic.findUniqueOrThrow({ where: { id: actor.clinicId }, select: { demoExpiresAt: true } });
  if (clinic.demoExpiresAt) throw new RuleError("DEMO_LOCKED");
}

async function manageAccounts(tx: Tx, actor: Actor) {
  authorize(actor, "clinic.manage", { clinicId: actor.clinicId });
  await requireRealClinic(tx, actor);
}

async function lockUser(tx: Tx, actor: Actor, userId: string) {
  const [user] = await tx.$queryRaw<{ id: string; email: string; role: UserRole; isActive: boolean }[]>`
    SELECT id, email, role::text AS role, is_active AS "isActive" FROM users
    WHERE id = ${userId}::uuid AND clinic_id = ${actor.clinicId}::uuid FOR UPDATE`;
  if (!user) throw new RuleError("NOT_FOUND");
  return user;
}

/** Semua baris admin dikunci berurutan, supaya dua admin tidak saling menurunkan sampai habis. */
async function requireAnotherAdmin(tx: Tx, actor: Actor, userId: string) {
  const admins = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM users WHERE clinic_id = ${actor.clinicId}::uuid AND role = 'ADMIN' AND is_active
    ORDER BY id FOR UPDATE`;
  if (!admins.some((admin) => admin.id !== userId)) throw new RuleError("LAST_ADMIN");
}

export async function createStaff(
  tx: Tx,
  actor: Actor,
  input: { name: string; email: string; password: string; role: DeskRole; position: string },
) {
  await manageAccounts(tx, actor);
  const user = await explainConflicts(() =>
    createAccount(tx, { clinicId: actor.clinicId, name: input.name, email: input.email, password: input.password, role: input.role }));
  await tx.clinicStaff.create({ data: { clinicId: actor.clinicId, userId: user.id, position: input.position } });
  await writeLog(tx, actor, { action: "user.create", objectType: "user", objectId: user.id, toStatus: input.role });
  return user.id;
}

/** Hanya antara resepsionis dan admin. Dokter dan pasien punya data yang melekat pada perannya. */
export async function changeStaffRole(tx: Tx, actor: Actor, input: { userId: string; role: DeskRole }) {
  await manageAccounts(tx, actor);
  if (input.role !== "ADMIN") await requireAnotherAdmin(tx, actor, input.userId);
  const user = await lockUser(tx, actor, input.userId);
  if (user.role !== "ADMIN" && user.role !== "RECEPTIONIST") throw new RuleError("WRONG_ACCOUNT_TYPE");
  if (user.role === input.role) throw new RuleError("STATUS_CHANGED");
  await tx.user.update({ where: { id: user.id }, data: { role: input.role } });
  await writeLog(tx, actor, { action: "user.change_role", objectType: "user", objectId: user.id, fromStatus: user.role, toStatus: input.role });
}

/** Dokter dinonaktifkan lewat setDoctorActive, karena jadwal dan sesinya ikut terpengaruh. */
export async function setAccountActive(tx: Tx, actor: Actor, input: { userId: string; active: boolean }) {
  await manageAccounts(tx, actor);
  if (!input.active) {
    // Reservasi mengunci baris pasien yang sama, jadi tidak bisa menyelip di antara keduanya.
    const [patient] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM patient_profiles WHERE user_id = ${input.userId}::uuid AND clinic_id = ${actor.clinicId}::uuid FOR UPDATE`;
    if (patient) {
      const active = await tx.queueRecord.count({
        where: { patientId: patient.id, status: { in: ["WAITING", "CALLED", "IN_CONSULTATION"] } },
      });
      if (active) throw new RuleError("PATIENT_HAS_NUMBERS");
    }
  }
  const target = await tx.user.findFirst({ where: { id: input.userId, clinicId: actor.clinicId }, select: { role: true } });
  if (target?.role === "ADMIN" && !input.active) await requireAnotherAdmin(tx, actor, input.userId);
  const user = await lockUser(tx, actor, input.userId);
  if (user.role === "DOCTOR") throw new RuleError("WRONG_ACCOUNT_TYPE");
  if (user.isActive === input.active) throw new RuleError("STATUS_CHANGED");
  await writeActive(tx, actor, user.id, input.active);
}

export async function writeActive(tx: Tx, actor: Actor, userId: string, active: boolean) {
  await tx.user.update({ where: { id: userId }, data: { isActive: active } });
  if (!active) await tx.authSession.deleteMany({ where: { userId } });
  await writeLog(tx, actor, {
    action: active ? "user.activate" : "user.deactivate", objectType: "user", objectId: userId,
    fromStatus: active ? "INACTIVE" : "ACTIVE", toStatus: active ? "ACTIVE" : "INACTIVE",
  });
}

/** Pengganti "lupa kata sandi": admin memberi kata sandi baru, dan semua perangkat lama keluar. */
export async function resetPassword(tx: Tx, actor: Actor, input: { userId: string; password: string }) {
  await manageAccounts(tx, actor);
  const user = await lockUser(tx, actor, input.userId);
  const { count } = await tx.authAccount.updateMany({
    where: { userId: user.id, providerId: "credential" },
    data: { password: await hashPassword(input.password) },
  });
  if (count === 0) throw new RuleError("WRONG_ACCOUNT_TYPE");
  await tx.authSession.deleteMany({ where: { userId: user.id } });
  // Pemilik akun yang tertahan karena terlalu banyak mencoba langsung bisa masuk lagi.
  await clearLoginAttempts(tx, user.email);
  // Kata sandinya sendiri tidak pernah masuk log.
  await writeLog(tx, actor, { action: "user.reset_password", objectType: "user", objectId: user.id });
}
