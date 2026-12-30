import { chromium, type Browser, type BrowserContextOptions } from "playwright-core";

/** Memakai Chrome atau Edge yang sudah terpasang, jadi tidak perlu mengunduh browser. */
export async function launchBrowser(): Promise<Browser> {
  const attempts = [{ channel: "chrome" }, { channel: "msedge" }, {}];
  const errors: string[] = [];
  for (const options of attempts) {
    try {
      return await chromium.launch({ ...options, args: ["--autoplay-policy=no-user-gesture-required"] });
    } catch (error) {
      errors.push((error as Error).message.split("\n")[0]!);
    }
  }
  throw new Error(`Tidak ada Chrome atau Edge yang bisa dijalankan:\n${errors.join("\n")}`);
}

export const PHONE: BrowserContextOptions = { viewport: { width: 375, height: 760 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
export const LAPTOP: BrowserContextOptions = { viewport: { width: 1280, height: 860 } };
export const TV: BrowserContextOptions = { viewport: { width: 1920, height: 1080 } };
