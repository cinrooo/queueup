import { spawnSync } from "node:child_process";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { parse } from "dotenv";

/** Kunci tanda tangan token real-time (ES256), dalam bentuk yang diterima Supabase. */
export function createSigningKey() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  return { ...privateKey.export({ format: "jwk" }), kid: randomUUID(), alg: "ES256", use: "sig", key_ops: ["sign", "verify"] };
}

export const readEnv = () => (existsSync(".env") ? parse(readFileSync(".env")) : {});

/** Berhenti bila .env bisa ikut masuk Git. */
export function requireIgnored() {
  const rules = existsSync(".gitignore") ? readFileSync(".gitignore", "utf8").split(/\r?\n/) : [];
  if (!rules.includes(".env") || !rules.includes(".env.*")) throw new Error(".gitignore belum menutup .env dan .env.*, jadi tidak ada yang ditulis.");
  const tracked = spawnSync("git", ["ls-files", "--", ".env", ".env.*"], { encoding: "utf8" });
  const leaked = (tracked.stdout ?? "").split(/\r?\n/).filter((name) => name && name !== ".env.example");
  if (leaked.length) throw new Error(`${leaked.join(", ")} sudah terlacak Git. Keluarkan dulu dengan: git rm --cached ${leaked.join(" ")}`);
}

function quote(name, value) {
  const line = value.replaceAll("\r", "").replaceAll("\n", "\\n");
  if (!line.includes('"')) return `"${line}"`;
  if (!line.includes("'")) return `'${line}'`;
  throw new Error(`${name} memuat dua jenis tanda kutip, jadi tidak bisa ditulis ke .env.`);
}

/** Menyimpan salinan isi lama, lalu mengganti hanya nilai yang disebut. */
export function updateEnv(changes) {
  const next = { ...readEnv(), ...changes };
  const text = Object.entries(next).map(([name, value]) => `${name}=${quote(name, value)}`).join("\n");
  let backup = null;
  if (existsSync(".env")) {
    backup = `.env.cadangan-${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}`;
    copyFileSync(".env", backup);
  }
  writeFileSync(".env", `${text}\n`, { mode: 0o600 });
  return backup;
}

/** Pertanyaan di terminal. Dengan secret, ketikannya tidak ditampilkan sama sekali. */
export function createPrompt() {
  if (!process.stdin.isTTY) throw new Error("Jalankan langsung di terminal, supaya ketikan rahasia bisa disembunyikan.");
  let muted = false;
  const output = new Writable({
    write(chunk, _, done) {
      if (!muted) process.stdout.write(chunk);
      done();
    },
  });
  const reader = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  reader.on("SIGINT", () => {
    console.log("\nDibatalkan.");
    process.exit(1);
  });
  return {
    async ask(question, { secret = false } = {}) {
      if (!secret) return (await reader.question(question)).trim();
      process.stdout.write(question);
      muted = true;
      const answer = await reader.question("");
      muted = false;
      process.stdout.write("\n");
      return answer.trim();
    },
    close: () => reader.close(),
  };
}

/** Menjalankan perintah npm dan meneruskan tampilannya. Mengembalikan true bila berhasil. */
export function npmRun(name) {
  console.log(`\n> npm run ${name}`);
  // Nama perintahnya tetap, tidak pernah dari masukan. shell dibutuhkan npm di Windows.
  return spawnSync(`npm run -s ${name}`, { stdio: "inherit", shell: true }).status === 0;
}
