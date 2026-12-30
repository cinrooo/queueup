/**
 * Hanya script yang membawa nonce permintaan ini yang boleh berjalan, jadi script yang
 * berhasil disisipkan orang lain tetap mati. style memakai unsafe-inline karena lebar bar
 * grafik ditulis sebagai atribut style; gaya tidak bisa menjalankan kode.
 */
export function buildCsp(nonce: string, options: { dev: boolean; supabaseUrl?: string }): string {
  const realtime = websocketOrigin(options.supabaseUrl);
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${options.dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self'${realtime ? ` ${realtime}` : ""}${options.dev ? " ws:" : ""}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** Browser hanya boleh membuka sambungan ke proyek Supabase sendiri. */
function websocketOrigin(url: string | undefined): string | null {
  try {
    return url ? new URL(url).origin.replace(/^http/, "ws") : null;
  } catch {
    return null;
  }
}
