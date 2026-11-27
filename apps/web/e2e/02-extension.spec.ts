import { chromium, expect, test } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { post } from "../../extension/test/fixture";

/**
 * The built extension, loaded into Chromium, on a copy of the Community page
 * markup served at the real coinmarketcap.com URL. Badges come from the web app
 * started by playwright.config.ts, which 01-pipeline.spec.ts has filled with graded calls
 * (files run in name order with one worker).
 * Build the extension first: WXT_API_BASE=http://localhost:3200 pnpm --filter @tr/extension build
 */
const EXTENSION = resolve(dirname(fileURLToPath(import.meta.url)), "../../extension/.output/chrome-mv3");

test("badges appear on the Community page", async () => {
  const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "tr-ext-")), {
    // The full Chromium build: the default headless shell cannot load extensions.
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
  });
  try {
    await context.route("https://coinmarketcap.com/community/**", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html><body><main data-test="home-post-list"><div role="grid">
          ${post({ handle: "bob", name: "bob", score: "110.5", text: "ETH looks weak", tag: "Bearish", postId: "9002" })}
          ${post({ handle: "someone_new", name: "Someone New", score: "99", text: "gm", postId: "1" })}
        </div></main></body></html>`,
      }),
    );
    // Chrome blocks a public site (coinmarketcap.com) from calling localhost
    // (Private Network Access). In production the API is a public HTTPS host, so
    // here the test relays the extension's request to the local server itself.
    await context.route("http://localhost:3200/api/v1/**", async (route) => route.fulfill({ response: await route.fetch() }));
    const page = await context.newPage();
    const failures: string[] = [];
    page.on("requestfailed", (r) => failures.push(`${r.url()} ${r.failure()?.errorText}`));
    await page.goto("https://coinmarketcap.com/community/");

    const badges = page.locator('[data-track-record="badge"]');
    await expect(badges, `failed requests: ${failures.join(", ")}`).toHaveCount(2, { timeout: 15_000 });
    const texts = await badges.evaluateAll((hosts) => hosts.map((h) => h.shadowRoot!.textContent!.replace(/\s+/g, " ")));
    expect(texts[0]).toContain("100% right");
    expect(texts[0]).toContain("1/1 calls");
    expect(texts[0]).toContain("No record"); // verdict issued before bob had any graded calls
    expect(texts[1]).toContain("No track record yet");
    const href = await badges.first().evaluate((h) => h.shadowRoot!.querySelector("a")!.href);
    expect(href).toMatch(/^http:\/\/localhost:3200\/author\/\d+$/);
  } finally {
    await context.close();
  }
});
