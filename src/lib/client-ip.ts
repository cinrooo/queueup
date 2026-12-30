/** Di Vercel header ini ditulis ulang oleh Vercel, jadi isinya bisa dipercaya. */
export const clientIp = (headers: Headers) => headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "tidak-diketahui";
