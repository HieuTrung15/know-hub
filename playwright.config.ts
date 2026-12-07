
import { randomUUID } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";

try { process.loadEnvFile(); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }

process.env.HUB_E2E_EMAIL ??= "browser-" + randomUUID().slice(0, 8) + "@knowledgehub.test";
process.env.HUB_E2E_PASSWORD ??= randomUUID() + "-local-test";
const browser = process.env.PLAYWRIGHT_CHANNEL || (process.platform === "win32" ? "msedge" : undefined);

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 45_000,
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: { ...devices["Desktop Chrome"], channel: browser, baseURL: "http://127.0.0.1:5178", trace: "retain-on-failure" },
  webServer: [
    { command: "npx tsx tests/e2e/server.ts", port: 8797, timeout: 30000 },
    { command: "npm run dev -- --port 5178 --strictPort --bypass-lock", url: "http://127.0.0.1:5178",
      env: { HUB_API_PORT: "8797", HUB_VITE_CACHE_DIR: ".artifacts/vite-e2e" }, timeout: 30000 },
  ],
});
