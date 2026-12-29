import { defineConfig } from "@playwright/test";

export const LOCAL = "http://localhost:4310";
export const SYNC = "http://localhost:4311";

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  workers: 2,
  fullyParallel: true,
  reporter: "list",
  use: {
    baseURL: LOCAL,
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
    viewport: { width: 1440, height: 900 },
    actionTimeout: 10_000,
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
    trace: "retain-on-failure",
  },
  webServer: [
    { command: "OUT_DIR=.tmp/out-local node scripts/serve.mjs 4310", url: LOCAL },
    { command: "OUT_DIR=.tmp/out-sync node scripts/serve.mjs 4311", url: SYNC },
    { command: "node tests/support/supabase.ts 54399", url: "http://127.0.0.1:54399/__test/count?email=x", gracefulShutdown: { signal: "SIGTERM", timeout: 5000 } },
  ],
});
