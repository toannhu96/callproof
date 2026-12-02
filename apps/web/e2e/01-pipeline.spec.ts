import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const FAKE = "http://localhost:4319";
const AUTH = { Authorization: "Bearer e2e-secret" };
const T0 = Date.parse("2026-11-20T12:00:00.000Z");
const at = (ms: number) => new Date(T0 + ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;

/** A Community post page the stand-in CMC site serves at /community/post/<id>/. */
const postPage = (handle: string, coins: { id: number; symbol: string }[], sentiment: number, postTime: number, text: string) => ({ handle, nickname: handle, coins, sentiment, postTime, text });
const ETH = { id: 1027, symbol: "ETH" };
const BTC = { id: 1, symbol: "BTC" };
const link = (id: string) => `https://coinmarketcap.com/community/post/${id}`;

async function check(request: APIRequestContext, now: string, url: string) {
  return request.post(`/api/v1/posts?now=${encodeURIComponent(now)}`, { data: { url } });
}

async function control(request: APIRequestContext, patch: Record<string, unknown>) {
  const res = await request.post(`${FAKE}/__control`, { data: patch });
  expect(res.ok()).toBe(true);
}

async function cron(request: APIRequestContext, route: "record" | "grade", now: string) {
  return request.get(`/api/cron/${route}?now=${encodeURIComponent(now)}`, { headers: AUTH });
}

/** Fails the test on any browser console error or page crash. */
function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  return errors;
}

test.describe.configure({ mode: "serial" });

test("cron routes refuse callers without the secret", async ({ request }) => {
  expect((await request.get("/api/cron/record")).status()).toBe(401);
  expect((await request.get("/api/cron/grade", { headers: { Authorization: "Bearer wrong" } })).status()).toBe(401);
});

test("empty database: honest empty states, no demo banner", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Who on CMC Community is actually right?");
  await expect(page.getByText("No calls recorded yet")).toBeVisible();
  await expect(page.getByText(/Demo data/)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("recorder snapshots prices; posts come from checked links", async ({ request }) => {
  // Same history the grader will read: ETH drifts down 0.2%/h, BTC up 0.2%/h, from T0.
  await control(request, {
    keyExpired: false,
    prices: { 1: 60000, 1027: 2000 },
    history: { t0: T0, coins: { 1: { base: 60000, perHour: 0.002 }, 1027: { base: 2000, perHour: -0.002 } } },
    pages: {
      // Both ETH calls posted 2 hours before "now"; the tag comes from the sign of sentiment.
      "9001": postPage("alice", [ETH], 4, T0 - 2 * HOUR, "ETH reclaims the range, targeting 2400."),
      "9002": postPage("bob", [ETH, BTC], -4, T0 - 2 * HOUR, "ETH rejected at resistance; expecting 1800. BTC holds."),
      "9003": postPage("carol", [ETH], 0, T0 - 3 * HOUR, "[news] Exchange X lists a new ETH product."),
      "9004": postPage("dave", [BTC], 0, T0 - HOUR, "[bull] BTC breakout incoming."),
      "9006": postPage("erin", [BTC], 2, T0 + HOUR, "BTC to new highs this week."),
    },
  });
  const res = await cron(request, "record", at(0));
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body).toMatchObject({ ok: true, classifier: "decisions-api", postsSource: "links" });
  expect(body.stats).toMatchObject({ trackedCoins: 2, snapshots: 2, postsSeen: 0, postsNew: 0 });
});

test("a checked link becomes a call with an exact time, graded at once for every horizon passed", async ({ request }) => {
  const bob = await (await check(request, at(0), link("9002"))).json();
  expect(bob).toMatchObject({ ok: true, status: "created", postId: "9002" });
  const alice = await (await check(request, at(0), `coinmarketcap.com/community/post/9001/?utm=x`)).json();
  expect(alice).toMatchObject({ ok: true, status: "created" });
  // carol: no tag, the Decisions API reads it as news. dave: no tag, the Decisions API reads "[bull]".
  expect(await (await check(request, at(0), link("9003"))).json()).toMatchObject({ ok: true, status: "not_a_call", callId: null });
  expect(await (await check(request, at(0), "9004")).json()).toMatchObject({ ok: true, status: "created" });

  const health = await (await request.get("/api/v1/health")).json();
  expect(health).toMatchObject({ dataMode: "live", posts: 4, calls: 3 });

  // Posted 2h ago with an exact time: the 1h horizon is already graded.
  const detail = await (await request.get(`/api/v1/calls/${bob.callId}`)).json();
  expect(JSON.stringify(detail)).toContain('"horizon":"1h"');
});

test("bad links are refused and a post is only stored once", async ({ request }) => {
  for (const bad of ["https://evil.example/community/post/9001", "https://coinmarketcap.com/community/profile/bob/", "hello"]) {
    const res = await check(request, at(HOUR), bad);
    expect(res.status()).toBe(400);
    expect(await res.json()).toMatchObject({ ok: false, error: "invalid_link" });
  }
  expect((await request.post("/api/v1/posts", { data: "not json", headers: { "Content-Type": "text/plain" } })).status()).toBe(400);
  const missing = await check(request, at(HOUR), link("123456"));
  expect(missing.status()).toBe(404);
  expect(await missing.json()).toMatchObject({ error: "not_found" });

  const first = await (await check(request, at(HOUR), link("9002"))).json();
  expect(first).toMatchObject({ ok: true, status: "existing", creditsUsed: 0 });
});

test("the scheduled grader adds the 24h grades from CMC history", async ({ request }) => {
  const graded = await (await cron(request, "grade", at(30 * HOUR))).json();
  expect(graded.stats).toMatchObject({ graded: 3, skipped: 0, missing: 0, authorsUpdated: 3 });
  const health = await (await request.get("/api/v1/health")).json();
  expect(health.graded24h).toBe(3);
});

test("pages show the graded results", async ({ page }) => {
  const errors = watchErrors(page);

  await page.goto("/");
  await expect(page.getByText(/Demo data/)).toHaveCount(0);
  const totals = page.getByRole("region", { name: "Totals" });
  await expect(totals.getByText("Calls graded")).toBeVisible();
  const feed = page.getByRole("region", { name: "Latest calls" });
  const bob = feed.getByRole("listitem").filter({ hasText: "bob" });
  await expect(bob.getByText("Hit", { exact: true })).toBeVisible();
  await expect(bob.getByText("+4.7% in 24h")).toBeVisible(); // ETH fell 4.7% over the 24h after bob's bearish call
  const alice = feed.getByRole("listitem").filter({ hasText: "alice" });
  await expect(alice.getByText("Miss", { exact: true })).toBeVisible();
  await expect(feed.getByText("carol")).toHaveCount(0);

  // Evidence page: outcomes per horizon and the receipts behind them.
  await bob.getByRole("link", { name: "See the evidence" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("bob's bearish call on ETH");
  const outcomes = page.getByRole("table").filter({ hasText: "vs BTC" });
  await expect(outcomes.getByRole("row", { name: /^1h/ })).not.toContainText("Not graded");
  await expect(outcomes.getByRole("row", { name: /^24h/ })).toContainText("+4.7%");
  await expect(outcomes.getByRole("row", { name: /^24h/ })).toContainText("+9.6%"); // BTC rose 4.9%, so the bearish call beat it by 9.6 points
  await expect(page.getByText(/Read from the post.s CoinMarketCap page/)).toBeVisible();
  // Price now comes from quotes/latest (2000 in the stand-in), with the move since the post.
  await expect(outcomes.getByRole("row", { name: /^Now/ })).toContainText("$2,000");
  await expect(page.getByText(/ETH price now:/)).toContainText("since the post");
  await expect(page.getByText("@bob")).toBeVisible();
  await expect(page.getByText("Direction from the Bullish/Bearish tag CoinMarketCap shows on the post")).toBeVisible();
  const receipts = page.getByRole("region", { name: "Receipts" });
  await expect(receipts.getByText("/v3/cryptocurrency/quotes/historical", { exact: true }).first()).toBeVisible();
  await expect(receipts.getByText(/sha256 [0-9a-f]{64}/).first()).toBeVisible();

  // Author page and leaderboard: thin records are shown but not ranked.
  await page.getByRole("link", { name: "bob" }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("bob");
  await expect(page.getByText(/Only 1 graded call/)).toBeVisible();

  await page.goto("/leaderboard");
  await expect(page.getByRole("heading", { name: /0 ranked authors, 3 not yet ranked/ })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Followers" })).toBeVisible();

  await page.goto("/judge");
  await expect(page.getByText(/Last recorder pass started/)).toBeVisible();

  expect(errors).toEqual([]);
});

test("pasting a link on the home page opens the graded call", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  const form = page.getByRole("region", { name: "Check a call" });
  await form.getByLabel("Check a call").fill("https://www.coinmarketcap.com/community/post/9006/");
  await form.getByRole("button", { name: "Check call" }).click();
  await expect(page).toHaveURL(/\/call\/\d+$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("erin's bullish call on BTC");

  await page.goto("/");
  await form.getByLabel("Check a call").fill("https://example.com/community/post/9006");
  await form.getByRole("button", { name: "Check call" }).click();
  await expect(form.getByRole("status")).toContainText("not a CoinMarketCap Community post link");
  expect(errors.filter((e) => !e.includes("400"))).toEqual([]);
});

test("an expired key stops the recorder with a clear 503", async ({ request, page }) => {
  await control(request, { keyExpired: true });
  const res = await cron(request, "record", at(31 * HOUR));
  expect(res.status()).toBe(503);
  expect(await res.json()).toMatchObject({ ok: false, error: "CoinMarketCap refused the API key", errorCode: "1004", httpStatus: 402 });

  await page.goto("/judge");
  await expect(page.getByText(/subscription plan has expired/)).toBeVisible();
  await control(request, { keyExpired: false });
});
