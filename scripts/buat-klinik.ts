import "dotenv/config";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { z } from "zod";
import { PASSWORD_MAX } from "@/lib/validation/login";
import { nameSchema, registerSchema } from "@/lib/validation/register";
import { getDb } from "@/server/db";
import { createClinicWithAdmin } from "@/server/services/first-clinic";

// Membuat klinik utama dan admin pertamanya di database baru. Dijalankan sekali per database.
// Kata sandinya diketik langsung dan tidak ditampilkan, jadi tidak tertinggal di riwayat terminal.

const adminPassword = z.string().min(12, "Kata sandi admin minimal 12 karakter.").max(PASSWORD_MAX, "Kata sandi terlalu panjang.");

let muted = false;
const output = new Writable({
  write(chunk, _, done) {
    if (!muted) process.stdout.write(chunk);
    done();
  },
});

async function main() {
  const db = getDb();
  const prompt = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY });
  const lines = prompt[Symbol.asyncIterator]();
  const ask = async <T>(question: string, schema: z.ZodType<T>, secret = false): Promise<T> => {
    for (;;) {
      process.stdout.write(question);
      muted = secret;
      const { value, done } = await lines.next();
      muted = false;
      if (secret) process.stdout.write("\n");
      if (done) throw new Error("Dibatalkan, tidak ada yang dibuat.");
      const parsed = schema.safeParse(value);
      if (parsed.success) return parsed.data;
      if (!process.stdin.isTTY) throw new Error(parsed.error.issues[0]!.message);
      console.log(parsed.error.issues[0]!.message);
    }
  };
  try {
    console.log(`Database tujuan: ${new URL(process.env.DATABASE_URL!).hostname}`);
    const clinicName = await ask("Nama klinik: ", nameSchema);
    const name = await ask("Nama admin: ", nameSchema);
    const email = await ask("Email admin: ", registerSchema.shape.email);
    const password = await ask("Kata sandi admin (minimal 12 karakter, tidak ditampilkan): ", adminPassword, true);
    await createClinicWithAdmin(db, { clinicName, name, email, password });
    console.log(`"${clinicName}" dibuat. Masuk di /masuk sebagai ${email}, lalu isi menu Kelola.`);
  } finally {
    prompt.close();
    await db.$disconnect();
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
