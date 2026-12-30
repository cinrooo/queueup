/** Database pengujian dikosongkan setiap kali, jadi namanya diperiksa ketat. */
export function getTestDatabaseUrl(source: Record<string, string | undefined> = process.env): string {
  const value = source.TEST_DATABASE_URL;
  if (!value) throw new Error("TEST_DATABASE_URL belum diisi. Lihat .env.example.");
  if (!new URL(value).pathname.endsWith("_test")) {
    throw new Error("Pengujian dibatalkan: nama database di TEST_DATABASE_URL harus berakhiran _test.");
  }
  return value;
}
