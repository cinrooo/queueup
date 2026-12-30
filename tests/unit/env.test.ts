import { describe, expect, it } from "vitest";
import { databaseConnection, isLocalHost, parseAuthEnv, parseDatabaseEnv } from "@/lib/env";
import { getTestDatabaseUrl } from "../helpers/test-database-url";

describe("konfigurasi environment", () => {
  it("menerima alamat PostgreSQL yang lengkap", () => {
    const DATABASE_URL = "postgresql://user:rahasia@localhost:5432/queueup";
    expect(parseDatabaseEnv({ DATABASE_URL, LAINNYA: "x" })).toEqual({ DATABASE_URL });
  });

  it.each([
    ["kosong", undefined],
    ["bukan alamat", "rahasia"],
    ["jenis database lain", "mysql://user:rahasia@localhost/queueup"],
    ["alamat lokal yang dialihkan", "postgresql://user:rahasia@localhost:5432/x?host=db.example.com"],
    ["tanpa nama database", "postgresql://user:rahasia@localhost:5432/"],
  ])("menolak nilai %s tanpa membocorkan isinya", (_, DATABASE_URL) => {
    let message = "";
    try {
      parseDatabaseEnv({ DATABASE_URL });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("DATABASE_URL");
    expect(message).not.toContain("rahasia");
  });
});

describe("konfigurasi login", () => {
  const BETTER_AUTH_SECRET = "x".repeat(32);

  it.each(["http://localhost:3000", "http://127.0.0.1:3000", "https://queueup.example"])("menerima %s", (url) => {
    expect(parseAuthEnv({ BETTER_AUTH_SECRET, BETTER_AUTH_URL: url }).BETTER_AUTH_URL).toBe(url);
  });

  it.each(["http://queueup.example", "http://localhost.example", "queueup.example", "", undefined])("menolak alamat %s", (url) => {
    expect(() => parseAuthEnv({ BETTER_AUTH_SECRET, BETTER_AUTH_URL: url })).toThrow("BETTER_AUTH_URL");
  });

  it("menolak rahasia yang kosong atau pendek tanpa membocorkannya", () => {
    for (const secret of [undefined, "", "pendek-sekali"]) {
      expect(() => parseAuthEnv({ BETTER_AUTH_SECRET: secret, BETTER_AUTH_URL: "http://localhost:3000" })).toThrow(/BETTER_AUTH_SECRET: (?!.*pendek-sekali)/);
    }
  });
});

describe("pengaman data contoh", () => {
  it("hanya mengenali database di laptop sendiri", () => {
    expect(isLocalHost("postgresql://a:b@localhost:5433/x")).toBe(true);
    expect(isLocalHost("postgresql://a:b@db.supabase.example:5432/x")).toBe(false);
    expect(isLocalHost("postgresql://localhost:b@db.supabase.example/localhost")).toBe(false);
  });
});

describe("pengaman database pengujian", () => {
  it("menolak database yang namanya tidak berakhiran _test", () => {
    expect(() => getTestDatabaseUrl({ TEST_DATABASE_URL: "postgresql://a@localhost/queueup_dev" })).toThrow("_test");
    expect(() => getTestDatabaseUrl({})).toThrow("belum diisi");
  });
});

describe("sambungan database", () => {
  const CERT = "-----BEGIN CERTIFICATE-----\\nabc\\n-----END CERTIFICATE-----";
  it("lokal tanpa enkripsi, server lain selalu terenkripsi dan diperiksa", () => {
    expect(databaseConnection(parseDatabaseEnv({ DATABASE_URL: "postgresql://a:b@localhost:5433/x" }))).not.toHaveProperty("ssl");
    for (const extra of ["", "?sslmode=disable", "?sslmode=no-verify&pgbouncer=true", "?uselibpqcompat=true&sslmode=require", "?SSLMODE=disable", "?ssl=false"]) {
      const { connectionString, ssl } = databaseConnection(parseDatabaseEnv({ DATABASE_URL: `postgresql://a:b@db.example.com:6543/x${extra}`, DATABASE_CA_CERT: CERT }));
      expect(connectionString).not.toMatch(/ssl|uselibpq/i);
      expect(ssl).toEqual({ rejectUnauthorized: true, ca: CERT.replaceAll("\\n", "\n") });
    }
  });
  it("sertifikat yang terpotong ditolak tanpa menampilkan isinya", () => {
    expect(() => parseDatabaseEnv({ DATABASE_URL: "postgresql://a:b@db.example.com/x", DATABASE_CA_CERT: "rahasia-abc" })).toThrow(/DATABASE_CA_CERT(?!.*rahasia-abc)/);
  });
});

describe("alamat preview Vercel", () => {
  const base = { BETTER_AUTH_SECRET: "x".repeat(32), VERCEL_BRANCH_URL: "queueup-git-coba.vercel.app" };
  it("dipakai hanya di preview, dan BETTER_AUTH_URL selalu menang", () => {
    expect(parseAuthEnv({ ...base, VERCEL_ENV: "preview" }).BETTER_AUTH_URL).toBe("https://queueup-git-coba.vercel.app");
    expect(parseAuthEnv({ ...base, VERCEL_ENV: "preview", BETTER_AUTH_URL: "https://lain.example" }).BETTER_AUTH_URL).toBe("https://lain.example");
    expect(() => parseAuthEnv({ ...base, VERCEL_ENV: "production" })).toThrow("BETTER_AUTH_URL");
  });
});
