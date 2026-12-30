import type { PrismaClient, UserRole } from "@/generated/prisma/client";
import type { Actor } from "@/server/policies/authorize";
import { AccessError } from "./errors";

type Row = {
  clinic_id: string;
  name: string;
  role: UserRole;
  is_active: boolean;
  demo_expired: boolean;
};

/**
 * Membaca peran dan status terbaru dari database, sehingga akun yang dinonaktifkan
 * dan demo yang lewat 2 jam langsung ditolak. Batas waktunya memakai jam database.
 */
export async function loadActor(db: Pick<PrismaClient, "$queryRaw">, userId: string): Promise<Actor> {
  const [row] = await db.$queryRaw<Row[]>`
    SELECT u.clinic_id, u.name, u.role::text AS role, u.is_active,
           coalesce(c.demo_expires_at <= clock_timestamp(), false) AS demo_expired
    FROM users u JOIN clinics c ON c.id = u.clinic_id
    WHERE u.id = ${userId}::uuid`;
  if (!row) throw new AccessError("UNAUTHENTICATED");
  if (row.demo_expired) throw new AccessError("DEMO_EXPIRED");
  if (!row.is_active) throw new AccessError("ACCOUNT_INACTIVE");
  return { userId, clinicId: row.clinic_id, role: row.role, name: row.name };
}
