import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { loginSchema } from "@/lib/validation/login";
import { config, PROTECTED, proxy } from "@/proxy";
import { ROLE_HOME } from "@/lib/roles";
import { handleAuthRequest } from "@/server/auth/handler";

describe("jalur /api/auth", () => {
  it.each([
    ["POST", "/sign-up/email"],
    ["POST", "/update-user"],
    ["POST", "/change-email"],
    ["POST", "/change-password"],
    ["POST", "/delete-user"],
    ["POST", "/request-password-reset"],
    ["GET", "/get-session"],
    ["GET", "/list-sessions"],
    ["GET", "/sign-in/email"],
    ["POST", "/sign-in/email/"],
    ["POST", "/sign-in/social"],
    ["POST", "//sign-in/email"],
    ["POST", "/sign-out/../sign-up/email"],
  ])("menutup %s %s tanpa menyentuh Better Auth", async (method, path) => {
    const getAuth = vi.fn();
    const response = await handleAuthRequest(new Request(`http://localhost:3000/api/auth${path}`, { method }), getAuth);
    expect(response.status).toBe(404);
    expect(getAuth).not.toHaveBeenCalled();
  });

  it.each(["/sign-in/email", "/sign-out"])("meneruskan POST %s", async (path) => {
    const handler = vi.fn(async () => new Response("ok"));
    await handleAuthRequest(new Request(`http://localhost:3000/api/auth${path}`, { method: "POST" }), () => ({ handler }) as never);
    expect(handler).toHaveBeenCalledOnce();
  });
});

describe("proxy", () => {
  const visit = (cookie?: string) =>
    proxy(new NextRequest("http://localhost:3000/admin?x=1", { headers: cookie ? { cookie } : {} }));

  it("mengalihkan pengunjung tanpa cookie login", () => {
    for (const cookie of [undefined, "lain=1", "better-auth.session_token=abc"]) {
      expect(visit(cookie).headers.get("location")).toBe("http://localhost:3000/masuk");
    }
  });

  it("meneruskan bila ada cookie, juga dengan awalan aman di https", () => {
    for (const cookie of ["queueup.session_token=abc", "__Secure-queueup.session_token=abc"]) {
      expect(visit(cookie).headers.get("location")).toBeNull();
    }
  });

  it("mencakup halaman utama semua peran dan halaman pasien lainnya", () => {
    const pages = [...Object.values(ROLE_HOME), "/reservasi", "/riwayat", "/jadwal"];
    expect([...PROTECTED].toSorted()).toEqual(pages.toSorted());
  });

  it("halaman publik tidak dialihkan, dan awalan yang mirip tidak ikut tertutup", () => {
    for (const path of ["/", "/masuk", "/daftar", "/layar/abc", "/administrasi"]) {
      expect(proxy(new NextRequest(`http://localhost:3000${path}`)).headers.get("location"), path).toBeNull();
    }
  });

  it("memasang nonce baru di setiap permintaan, dan hanya mengizinkan server real-time sendiri", () => {
    vi.stubEnv("SUPABASE_URL", "https://contoh.supabase.co");
    const [first, second] = [visit("queueup.session_token=abc"), visit("queueup.session_token=abc")].map((r) => r.headers.get("content-security-policy")!);
    vi.unstubAllEnvs();
    expect(first).toMatch(/script-src 'self' 'nonce-[\w-]{36}' 'strict-dynamic';/);
    expect(first).not.toBe(second);
    expect(first).toContain("connect-src 'self' wss://contoh.supabase.co;");
    expect(first).not.toMatch(/unsafe-eval|script-src[^;]*unsafe-inline|\*/);
  });

  it("berjalan di semua halaman, tetapi tidak di API dan berkas statis", () => {
    const pattern = new RegExp(`^${config.matcher[0]}$`);
    for (const path of ["/", "/admin/laporan", "/layar/abc", "/apik"]) expect(pattern.test(path), path).toBe(true);
    for (const path of ["/api/realtime", "/_next/static/x.js", "/foto/dokter-pria.webp"]) expect(pattern.test(path), path).toBe(false);
  });
});

describe("isian login", () => {
  it("merapikan email dan tidak mengubah kata sandi", () => {
    expect(loginSchema.parse({ email: "  Admin@Contoh.test ", password: " Rahasia " })).toEqual({
      email: "admin@contoh.test", password: " Rahasia ",
    });
  });

  it.each([
    [{ email: "bukan-email", password: "x" }],
    [{ email: "a@contoh.test", password: "" }],
    [{ email: "a@contoh.test", password: "x".repeat(129) }],
    [{}],
  ])("menolak %j", (input) => {
    expect(loginSchema.safeParse(input).success).toBe(false);
  });
});
