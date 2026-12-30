import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Page } from "playwright-core";
import { expect } from "vitest";

const source = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

type Violation = { id: string; impact: string; nodes: { target: string[]; failureSummary: string }[] };

/** Pemeriksaan otomatis WCAG 2.2 A dan AA dengan axe-core. Tidak menggantikan uji pembaca layar oleh orang. */
export async function checkAccessibility(page: Page, name: string) {
  await page.evaluate(source); // Dijalankan lewat protokol browser, jadi tidak terhalang CSP halaman.
  const violations = await page.evaluate(async () => {
    const { axe } = window as unknown as { axe: { run: (context: Document, options: object) => Promise<{ violations: Violation[] }> } };
    return (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] })).violations;
  });
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((node) => `${node.target} ${node.failureSummary}`).join(" | ")}`), `aksesibilitas ${name}`).toEqual([]);
}
