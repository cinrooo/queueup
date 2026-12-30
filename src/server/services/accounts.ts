import "server-only";
import { hashPassword } from "better-auth/crypto";
import { Prisma, type PrismaClient, type UserRole } from "@/generated/prisma/client";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/validation/login";
import { writeLog } from "./activity";
import { RuleError } from "./errors";

/**
 * Membuat akun, dalam format yang dibaca Better Auth. Hanya dipanggil kode server, dan
 * peran selalu ditentukan pemanggilnya. Akun demo tidak punya kata sandi (null), jadi
 * tidak bisa dimasuki lewat halaman login.
 */
export async function createAccount(
  tx: Prisma.TransactionClient,
  input: { clinicId: string; name: string; email: string; role: UserRole; password: string | null },
) {
  const { password } = input;
  if (password !== null && (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX)) {
    throw new Error(`Kata sandi harus ${PASSWORD_MIN} sampai ${PASSWORD_MAX} karakter.`);
  }
  const user = await tx.user.create({
    data: {
      clinicId: input.clinicId,
      name: input.name,
      email: input.email.trim().toLowerCase(),
      role: input.role,
    },
  });
  if (password !== null) {
    await tx.authAccount.create({
      data: { userId: user.id, accountId: user.id, providerId: "credential", password: await hashPassword(password) },
    });
  }
  return user;
}

/** QueueUp melayani satu klinik. Yang lain di tabel ini adalah salinan demo. */
export async function findMainClinicId(db: Pick<PrismaClient, "clinic">): Promise<string> {
  const clinic = await db.clinic.findFirst({
    where: { demoExpiresAt: null },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (!clinic) throw new RuleError("NO_CLINIC");
  return clinic.id;
}

/** Pendaftaran dari halaman publik. Selalu menghasilkan peran pasien di klinik utama. */
export async function registerPatient(
  db: PrismaClient,
  input: { name: string; phone: string; email: string; password: string },
) {
  const clinicId = await findMainClinicId(db);
  try {
    return await db.$transaction(async (tx) => {
      const user = await createAccount(tx, {
        clinicId, name: input.name, email: input.email, password: input.password, role: "PATIENT",
      });
      await tx.patientProfile.create({ data: { clinicId, userId: user.id, name: input.name, phone: input.phone } });
      await writeLog(tx, { userId: user.id, clinicId, role: "PATIENT", name: user.name }, {
        action: "user.register", objectType: "user", objectId: user.id,
      });
      return user;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new RuleError("EMAIL_TAKEN");
    throw error;
  }
}
