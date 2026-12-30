/**
 * Nilai yang diawali =, +, -, @, tab, atau baris baru dijalankan sebagai rumus oleh Excel,
 * jadi diberi tanda petik. Angka dari kita sendiri tidak pernah diubah.
 */
function cell(value: string | number | null): string {
  if (value === null) return "";
  if (typeof value === "number") return String(value).replace(".", ",");
  const safe = /^\s*[=+\-@\t\r\n]/.test(value) ? `'${value}` : value;
  return /[";\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** Titik koma dan koma desimal mengikuti Excel berbahasa Indonesia. BOM membuat huruf beraksen terbaca. */
export const toCsv = (rows: (string | number | null)[][]) =>
  `\uFEFF${rows.map((row) => row.map(cell).join(";")).join("\r\n")}\r\n`;
