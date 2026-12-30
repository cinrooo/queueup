import { z } from "zod";
import { PASSWORD_MAX, PASSWORD_MIN } from "./login";

export const nameSchema = z
  .string()
  .trim()
  .min(2, "Tulis nama minimal 2 huruf.")
  .max(80, "Nama terlalu panjang.")
  // Karakter kendali bisa merusak tampilan loket dan layar TV.
  .regex(/^[^\p{C}]+$/u, "Nama berisi karakter yang tidak didukung.");

/** Menyimpan nomor Indonesia dalam satu bentuk: 08xxxxxxxxxx. */
export const phoneSchema = z
  .string()
  .transform((value) => value.replace(/[\s().-]/g, "").replace(/^(\+?62)/, "0"))
  .pipe(z.string().regex(/^0\d{8,13}$/, "Tulis nomor telepon Indonesia, misalnya 0812 3456 7890."));

export const registerSchema = z.object({
  name: nameSchema,
  phone: phoneSchema,
  email: z.string().trim().toLowerCase().pipe(z.email("Tulis alamat email yang lengkap.").max(254)),
  password: z
    .string()
    .min(PASSWORD_MIN, `Kata sandi minimal ${PASSWORD_MIN} karakter.`)
    .max(PASSWORD_MAX, "Kata sandi terlalu panjang."),
});
