import { z } from "zod";

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email("Tulis alamat email yang lengkap.")),
  // Panjang minimal sengaja tidak disebut, supaya tidak menjadi petunjuk bagi penebak.
  password: z.string().min(1, "Isi kata sandi.").max(PASSWORD_MAX, "Kata sandi terlalu panjang."),
});
