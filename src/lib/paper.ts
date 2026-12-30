// Ditulis lengkap supaya Tailwind menemukan nama kelasnya.
const PAPERS = ["bg-paper-pink", "bg-paper-yellow", "bg-paper-green", "bg-paper-blue"] as const;

/** Warna kertas karcis untuk satu huruf dokter. */
export const paperFor = (letter: string) => PAPERS[(letter.charCodeAt(0) - 65) % PAPERS.length] ?? PAPERS[0];
