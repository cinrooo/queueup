import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { databaseConnection, parseDatabaseEnv } from "@/lib/env";

function createClient() {
  return new PrismaClient({
    adapter: new PrismaPg({
      ...databaseConnection(parseDatabaseEnv(process.env)),
      // Supabase Free membatasi jumlah koneksi, jadi tiap instance memakai sedikit saja.
      max: 5,
      connectionTimeoutMillis: 10_000,
    }),
    // Saat ramai, transaksi mengantre di baris sesi. Bawaan Prisma (2 dan 5 detik) terlalu singkat.
    transactionOptions: { maxWait: 10_000, timeout: 15_000 },
  });
}

const cache = globalThis as typeof globalThis & { queueupDb?: PrismaClient };

/** Dibuat saat pertama kali dipakai, sehingga `next build` tidak membutuhkan database. */
export function getDb(): PrismaClient {
  return (cache.queueupDb ??= createClient());
}
