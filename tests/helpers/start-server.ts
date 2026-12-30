import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { REALTIME_ENV } from "./realtime-key";
import { getTestDatabaseUrl } from "./test-database-url";

const PORT = "3210";
export const SERVER_URL = `http://localhost:${PORT}`;

/** Menyalakan hasil build Next.js dengan database pengujian. */
export default async function setup() {
  if (!existsSync(join(process.cwd(), ".next/BUILD_ID"))) {
    throw new Error("Belum ada hasil build. Jalankan lewat: npm run test:e2e");
  }
  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", PORT], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      DATABASE_URL: getTestDatabaseUrl(),
      BETTER_AUTH_URL: SERVER_URL,
      ...REALTIME_ENV,
      BETTER_AUTH_SECRET: "rahasia-khusus-pengujian-bukan-untuk-server",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  server.stdout.on("data", (chunk) => (output += chunk));
  server.stderr.on("data", (chunk) => (output += chunk));

  for (let attempt = 0; ; attempt++) {
    if (server.exitCode !== null || attempt === 100) {
      server.kill();
      throw new Error(`Server pengujian tidak menyala:\n${output}`);
    }
    if (output.includes("Ready")) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return () => {
    server.kill();
  };
}
