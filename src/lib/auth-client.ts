import { ruleMessage } from "./messages";

const ACCESS_MESSAGES: Record<string, string> = {
  ACCOUNT_INACTIVE: "Akun ini sudah dinonaktifkan. Hubungi klinik.",
  DEMO_EXPIRED: "Demo ini sudah berakhir. Mulai demo baru dari halaman depan.",
};

/** Mengirim ke /api/auth. Mengembalikan null bila berhasil, atau pesan untuk pengguna. */
export async function postAuth(path: string, body: object): Promise<string | null> {
  let response: Response;
  try {
    response = await fetch(`/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return "Tidak tersambung ke server. Periksa internet.";
  }
  if (response.ok) return null;
  if (response.status === 429) {
    const seconds = Number(response.headers.get("X-Retry-After")) || 60;
    return `Terlalu banyak percobaan. Coba lagi dalam ${seconds > 90 ? `${Math.ceil(seconds / 60)} menit` : `${seconds} detik`}.`;
  }
  if (response.status === 401) return "Email atau kata sandi salah.";
  const { code = "" }: { code?: string } = await response.json().catch(() => ({}));
  return ACCESS_MESSAGES[code] ?? ruleMessage(code);
}
