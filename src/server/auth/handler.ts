import "server-only";
import type { Auth } from "./auth";

/**
 * Better Auth membuka puluhan alamat. Yang boleh diakses dari luar hanya yang dipakai,
 * jadi pendaftaran bawaan, ubah profil, dan ubah peran lewat jalur ini mustahil.
 */
const ALLOWED = new Set([
  "POST /api/auth/sign-in/email",
  "POST /api/auth/sign-out",
  "POST /api/auth/register",
  "POST /api/auth/demo/start",
  "POST /api/auth/demo/role",
]);

export async function handleAuthRequest(request: Request, getAuth: () => Auth): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (!ALLOWED.has(`${request.method} ${pathname}`)) {
    return Response.json({ code: "NOT_FOUND" }, { status: 404 });
  }
  return getAuth().handler(request);
}
