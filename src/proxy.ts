import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { buildCsp } from "@/lib/csp";
import { AUTH_COOKIE_PREFIX, LOGIN_PATH } from "@/lib/roles";

/** Halaman yang membutuhkan login. Awalan ini mencakup semua halaman di bawahnya. */
export const PROTECTED = ["/dashboard", "/reservasi", "/riwayat", "/dokter", "/loket", "/jadwal", "/admin"] as const;

/**
 * Memasang Content Security Policy, dan mengalihkan pengunjung tanpa cookie lebih awal.
 * Pengalihan itu BUKAN pengaman: cookie-nya tidak diperiksa di sini. Pemeriksaan sebenarnya
 * ada di requirePageRole dan requireActor.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const needsLogin = PROTECTED.some((path) => pathname === path || pathname.startsWith(`${path}/`));
  if (needsLogin && !getSessionCookie(request, { cookiePrefix: AUTH_COOKIE_PREFIX })) {
    return NextResponse.redirect(new URL(LOGIN_PATH, request.url));
  }
  const policy = buildCsp(crypto.randomUUID(), { dev: process.env.NODE_ENV === "development", supabaseUrl: process.env.SUPABASE_URL });
  const headers = new Headers(request.headers);
  // Next.js membaca nonce dari sini dan memasangnya ke semua script-nya.
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = { matcher: ["/((?!api/|_next/static|_next/image|foto/|favicon.ico).*)"] };
