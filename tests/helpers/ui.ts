import type { Browser, BrowserContextOptions, Page } from "playwright-core";
import { expect } from "vitest";
import { PASSWORD, randomIp } from "./login";
import { SERVER_URL } from "./start-server";

/** Membuka halaman yang mencatat setiap kesalahan JavaScript ke daftar problems. */
export async function openPage(browser: Browser, options: BrowserContextOptions, problems: string[]): Promise<Page> {
  const context = await browser.newContext({ ...options, baseURL: SERVER_URL, extraHTTPHeaders: { "x-forwarded-for": randomIp() } });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (error) => problems.push(`${page.url()}: ${error.message}`));
  page.on("console", (message) => {
    // 4xx dan sambungan yang sengaja diputus memang diuji, bukan kesalahan halaman.
    if (message.type() === "error" && !/Failed to load resource|WebSocket connection to/.test(message.text())) {
      problems.push(`${page.url()}: ${message.text()}`);
    }
  });
  return page;
}

/** Memeriksa halaman tidak melebar ke samping, dan menyimpan gambarnya bila diminta. */
export async function shot(page: Page, name: string) {
  if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/${name}.png`, fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${name} melebar ke samping`).toBeLessThanOrEqual(0);
}

export async function signIn(page: Page, email: string) {
  await page.goto("/masuk");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Kata sandi").fill(PASSWORD);
  await page.getByRole("button", { name: "Masuk" }).click();
}

export const waitText = (page: Page, text: string | RegExp) => page.getByText(text).first().waitFor();
export const waitLive = (page: Page, status: "live" | "polling") => page.locator(`[data-live="${status}"]`).waitFor();
