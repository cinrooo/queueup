import { z } from "zod";

const postgresUrl = z
  .string({ error: "wajib diisi" })
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        ["postgres:", "postgresql:"].includes(url.protocol) && url.pathname.length > 1 &&
        // pg mendahulukan parameter host, sehingga alamat yang tampak lokal bisa menuju server lain.
        !url.searchParams.has("host")
      );
    } catch {
      return false;
    }
  }, "harus berupa alamat PostgreSQL lengkap dengan nama database");

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

export const isLocalHost = (url: string) => LOCAL_HOSTS.includes(new URL(url).hostname);

const appUrl = z
  .string({ error: "wajib diisi" })
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" || (url.protocol === "http:" && isLocalHost(value));
    } catch {
      return false;
    }
  }, "harus berupa alamat https, kecuali untuk localhost");

/** Sertifikat boleh ditulis satu baris dengan \\n, karena itu bentuk yang paling mudah ditempel. */
const certificate = z
  .string()
  .transform((value) => value.replaceAll("\\n", "\n").trim())
  .refine((value) => /^-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----$/.test(value), "harus berupa isi berkas .crt lengkap");

const databaseSchema = z.object({ DATABASE_URL: postgresUrl, DATABASE_CA_CERT: certificate.optional() });

/**
 * Sambungan ke database di luar laptop selalu dienkripsi dan sertifikatnya diperiksa.
 * Tanpa ini, pustaka pg diam-diam memakai sambungan polos. Parameter ssl di alamatnya
 * dibuang, karena bisa menimpa aturan ini.
 */
export function databaseConnection(env: z.infer<typeof databaseSchema>) {
  if (isLocalHost(env.DATABASE_URL)) return { connectionString: env.DATABASE_URL };
  const url = new URL(env.DATABASE_URL);
  for (const name of [...url.searchParams.keys()]) if (/^ssl/i.test(name) || name === "uselibpqcompat") url.searchParams.delete(name);
  return { connectionString: url.toString(), ssl: { rejectUnauthorized: true, ca: env.DATABASE_CA_CERT } };
}

const authSchema = z.object({
  BETTER_AUTH_SECRET: z.string({ error: "wajib diisi" }).min(32, "minimal 32 karakter acak"),
  BETTER_AUTH_URL: appUrl,
});

const signingKey = z.string().transform((value, ctx) => {
  try {
    return z
      .object({
        kty: z.literal("EC"), crv: z.literal("P-256"), kid: z.string().min(1), x: z.string().min(1), y: z.string().min(1), d: z.string().min(1),
      })
      .parse(JSON.parse(value));
  } catch {
    ctx.addIssue({ code: "custom", message: "harus berupa kunci privat ES256 dari npm run realtime:key" });
    return z.NEVER;
  }
});

const realtimeSchema = z.object({
  SUPABASE_URL: appUrl,
  SUPABASE_PUBLISHABLE_KEY: z.string({ error: "wajib diisi" }).min(1, "wajib diisi"),
  SUPABASE_JWT_KEY: signingKey,
});

export type RealtimeEnv = z.infer<typeof realtimeSchema>;

export type AuthEnv = z.infer<typeof authSchema>;

type Source = Record<string, string | undefined>;

/** Pesan kesalahan hanya menyebut nama, tidak pernah isinya. */
function parse<T extends z.ZodType>(schema: T, source: Source): z.infer<T> {
  const result = schema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `- ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`Konfigurasi environment belum benar:\n${problems}`);
  }
  return result.data;
}

export const parseDatabaseEnv = (source: Source) =>
  parse(databaseSchema, { DATABASE_URL: source.DATABASE_URL, DATABASE_CA_CERT: source.DATABASE_CA_CERT || undefined });
/** null berarti Supabase memang belum dipakai. Bila hanya sebagian yang terisi, itu kesalahan. */
export function parseRealtimeEnv(source: Source): RealtimeEnv | null {
  const names = Object.keys(realtimeSchema.shape);
  if (names.every((name) => !source[name])) return null;
  return parse(realtimeSchema, Object.fromEntries(names.map((name) => [name, source[name] || undefined])));
}

/**
 * Alamat preview Vercel berbeda untuk setiap branch. Bila BETTER_AUTH_URL tidak diisi di
 * preview, dipakai alamat branch yang ditulis Vercel sendiri. Di production tetap wajib diisi.
 */
export function parseAuthEnv(source: Source): AuthEnv {
  const branch = source.VERCEL_ENV === "preview" && source.VERCEL_BRANCH_URL ? `https://${source.VERCEL_BRANCH_URL}` : undefined;
  return parse(authSchema, { ...source, BETTER_AUTH_URL: source.BETTER_AUTH_URL || branch });
}
