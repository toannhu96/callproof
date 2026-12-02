import { defineConfig } from "@playwright/test";

const WEB = 3200;
const FAKE = 4319;

/**
 * End-to-end: the real web app (production build) against stand-in CoinMarketCap
 * and OpenAI servers, on a fresh throwaway database. Run with `pnpm e2e`.
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${WEB}`, trace: "off" },
  webServer: [
    { command: `node e2e/fake-apis.mjs`, port: FAKE, env: { FAKE_API_PORT: String(FAKE) }, reuseExistingServer: false },
    {
      command: `rm -rf .e2e-db && next start -p ${WEB}`,
      port: WEB,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        PGLITE_DIR: ".e2e-db",
        CRON_SECRET: "e2e-secret",
        CMC_PRO_API_KEY: "e2e-fake-key",
        CMC_API_BASE: `http://localhost:${FAKE}`,
        CMC_WEB_BASE: `http://localhost:${FAKE}`,
        OPENAI_API_KEY: "e2e-fake-key",
        OPENAI_API_BASE: `http://localhost:${FAKE}`,
        TR_ALLOW_CLOCK_OVERRIDE: "1",
        TR_CHECKS_PER_MINUTE: "100",
        NEXT_PUBLIC_SITE_URL: `http://localhost:${WEB}`,
      },
    },
  ],
});
