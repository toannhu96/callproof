import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const FAKE = "http://localhost:4319";
const AUTH = { Authorization: "Bearer e2e-secret" };
const T0 = Date.parse("2026-11-20T12:00:00.000Z");
const at = (ms: number) => new Date(T0 + ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;

const post = (id: string, nickname: string, coinId: number, symbol: string, text: string, minutesBefore: number) => ({
  post_id: id,
  owner: { nickname, avatar_url: "" },
  text_content: text,
  like_count: "12",
  comment_count: "3",
  post_time: String(T0 - minutesBefore * MIN),
  language_code: "en",
  currencies: [{ id: coinId, symbol, slug: symbol.toLowerCase() }],
});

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

test("first recorder pass: records posts, prices and receipts, classifies, opens calls", async ({ request }) => {
  await control(request, {
    keyExpired: false,
    prices: { 1: 60000, 1027: 2000 },
    posts: {
      "1027": [
        post("9001", "alice", 1027, "ETH", "[bull] ETH reclaims the range, targeting 2400 this week.", 2),
        post("9002", "bob", 1027, "ETH", "[bear] ETH rejected at resistance again; expecting 1800.", 3),
        post("9003", "carol", 1027, "ETH", "[news] Exchange X lists a new ETH product.", 4),
      ],
      "1": [post("9004", "dave", 1, "BTC", "[bull] BTC breakout incoming.", 1)],
    },
  });

  const res = await cron(request, "record", at(0));
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body).toMatchObject({ ok: true, classifier: "decisions-api" });
  // carol's news repost is classified but is not a call.
  expect(body.stats).toMatchObject({ trackedCoins: 2, snapshots: 2, postsNew: 4, classified: 4, callsCreated: 3, postsEndpointBlocked: false });

  const health = await (await request.get("/api/v1/health")).json();
  expect(health).toMatchObject({ ok: true, dataMode: "live", posts: 4, calls: 3 });
});

test("second pass is idempotent and grades the 1h horizon against recorded prices", async ({ request }) => {
  await control(request, { prices: { 1: 61200, 1027: 2100 } }); // BTC +2%, ETH +5%
  const again = await (await cron(request, "record", at(HOUR))).json();
  expect(again.stats).toMatchObject({ postsSeen: 4, postsNew: 0, callsCreated: 0 });

  const graded = await (await cron(request, "grade", at(HOUR + MIN))).json();
  expect(graded.stats).toMatchObject({ graded: 3, missing: 0 });
});

test("24h pass grades every call and builds author records", async ({ request }) => {
  await control(request, { prices: { 1: 57000, 1027: 1900 }, posts: {} }); // BTC -5%, ETH -5%
  await cron(request, "record", at(24 * HOUR));
  const graded = await (await cron(request, "grade", at(24 * HOUR + MIN))).json();
  expect(graded.stats).toMatchObject({ graded: 3, missing: 0, authorsUpdated: 3 });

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
  await expect(bob.getByText("+5.0% in 24h")).toBeVisible();
  const alice = feed.getByRole("listitem").filter({ hasText: "alice" });
  await expect(alice.getByText("Miss", { exact: true })).toBeVisible();
  await expect(feed.getByText("carol")).toHaveCount(0);

  // Evidence page: outcomes per horizon and the receipts behind them.
  await bob.getByRole("link", { name: "See the evidence" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("bob's bearish call on ETH");
  const outcomes = page.getByRole("table").filter({ hasText: "vs BTC" });
  await expect(outcomes.getByRole("row", { name: /^1h/ })).toContainText("−5.0%");
  await expect(outcomes.getByRole("row", { name: /^24h/ })).toContainText("+5.0%");
  await expect(outcomes.getByRole("row", { name: /^24h/ })).toContainText("0.0%"); // BTC fell 5% too: no alpha
  const receipts = page.getByRole("region", { name: "Receipts" });
  await expect(receipts.getByText("/v1/content/posts/latest", { exact: true })).toBeVisible();
  await expect(receipts.getByText("/v3/cryptocurrency/quotes/latest", { exact: true }).first()).toBeVisible();
  await expect(receipts.getByText(/sha256 [0-9a-f]{64}/).first()).toBeVisible();

  // Author page and leaderboard: thin records are shown but not ranked.
  await page.getByRole("link", { name: "bob" }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("bob");
  await expect(page.getByText(/Only 1 graded call/)).toBeVisible();

  await page.goto("/leaderboard");
  await expect(page.getByRole("heading", { name: /0 ranked authors, 3 not yet ranked/ })).toBeVisible();

  await page.goto("/judge");
  await expect(page.getByText(/Last recorder pass started/)).toBeVisible();

  expect(errors).toEqual([]);
});

test("public badge API answers the extension's query", async ({ request }) => {
  const res = await request.get("/api/v1/badges?authors=bob,alice,nobody&posts=9002", { headers: { Origin: "https://coinmarketcap.com" } });
  expect(res.headers()["access-control-allow-origin"]).toBe("https://coinmarketcap.com");
  const body = await res.json();
  expect(body.authors.map((a: { nickname: string }) => a.nickname).sort()).toEqual(["alice", "bob"]);
  expect(body.authors.find((a: { nickname: string }) => a.nickname === "bob")).toMatchObject({ decided: 1, hits: 1, ranked: false });
  expect(body.posts).toEqual([expect.objectContaining({ postId: "9002", label: "NO_RECORD" })]);
  expect((await request.get("/api/v1/badges?authors=" + "x,".repeat(200))).status()).toBe(400);
});

test("an expired key stops the recorder with a clear 503", async ({ request, page }) => {
  await control(request, { keyExpired: true });
  const res = await cron(request, "record", at(25 * HOUR));
  expect(res.status()).toBe(503);
  expect(await res.json()).toMatchObject({ ok: false, error: "CoinMarketCap refused the API key", errorCode: "1004", httpStatus: 402 });

  await page.goto("/judge");
  await expect(page.getByText(/subscription plan has expired/)).toBeVisible();
  await control(request, { keyExpired: false });
});
