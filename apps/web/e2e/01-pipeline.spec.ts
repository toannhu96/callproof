import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const FAKE = "http://localhost:4319";
const AUTH = { Authorization: "Bearer e2e-secret" };
const T0 = Date.parse("2026-11-20T12:00:00.000Z");
const at = (ms: number) => new Date(T0 + ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;

/** A post as the extension reports it from the Community page. */
const report = (postId: string, handle: string, coinIds: number[], declaredTag: "bullish" | "bearish" | null, ageText: string, excerpt: string) => ({
  postId,
  handle,
  displayName: handle,
  coinIds,
  declaredTag,
  ageText,
  excerpt,
  influenceScore: handle === "alice" ? 300 : 110,
});

async function observe(request: APIRequestContext, now: string, observations: ReturnType<typeof report>[]) {
  return request.post(`/api/v1/observations?now=${encodeURIComponent(now)}`, { data: { observations }, headers: { Origin: "https://coinmarketcap.com" } });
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

test("recorder snapshots prices and leaves posts to the extension", async ({ request }) => {
  // Same history the grader will read: ETH drifts down 0.2%/h, BTC up 0.2%/h, from T0.
  await control(request, {
    keyExpired: false,
    prices: { 1: 60000, 1027: 2000 },
    history: { t0: T0, coins: { 1: { base: 60000, perHour: 0.002 }, 1027: { base: 2000, perHour: -0.002 } } },
  });
  const res = await cron(request, "record", at(0));
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body).toMatchObject({ ok: true, classifier: "decisions-api", postsSource: "extension" });
  expect(body.stats).toMatchObject({ trackedCoins: 2, snapshots: 2, postsSeen: 0, postsNew: 0 });
});

test("extension reports become calls priced from CMC history", async ({ request }) => {
  const res = await observe(request, at(0), [
    report("9001", "alice", [1027], "bullish", "2h", "ETH reclaims the range, targeting 2400."),
    report("9002", "bob", [1027], "bearish", "2h", "ETH rejected at resistance; expecting 1800."),
    report("9003", "carol", [1027], null, "3h", "[news] Exchange X lists a new ETH product."),
    report("9004", "dave", [1], null, "1h", "[bull] BTC breakout incoming."),
    report("9005", "eve", [1027], "bullish", "whenever", "unreadable age"),
  ]);
  expect(res.status()).toBe(200);
  expect(res.headers()["access-control-allow-origin"]).toBe("https://coinmarketcap.com");
  const body = await res.json();
  // carol: classified as news, not a call. dave: no tag, the Decisions API reads "[bull]".
  expect(body).toMatchObject({ ok: true, accepted: 4, callsCreated: 3, rejected: [{ postId: "9005", reason: "unreadable_age" }] });

  const health = await (await request.get("/api/v1/health")).json();
  expect(health).toMatchObject({ dataMode: "live", posts: 4, calls: 3 });
});

test("reports are validated and the first report of a post wins", async ({ request }) => {
  expect((await request.post("/api/v1/observations", { data: { observations: [{ postId: "x" }] } })).status()).toBe(400);
  expect((await request.post("/api/v1/observations", { data: "not json", headers: { "Content-Type": "text/plain" } })).status()).toBe(400);
  const again = await (await observe(request, at(HOUR), [report("9002", "mallory", [1027], "bullish", "5m", "changed")])).json();
  expect(again).toMatchObject({ accepted: 0, duplicates: 1, callsCreated: 0 });
});

test("grading reads CMC history and skips the 1h horizon for approximate times", async ({ request }) => {
  const graded = await (await cron(request, "grade", at(30 * HOUR))).json();
  // Three calls: 24h graded for each; 1h skipped for each ("2h"/"1h" ages are only known to ±30 min).
  expect(graded.stats).toMatchObject({ graded: 3, skipped: 3, missing: 0, authorsUpdated: 3 });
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
  await expect(outcomes.getByRole("row", { name: /^1h/ })).toContainText("Not graded");
  await expect(outcomes.getByRole("row", { name: /^24h/ })).toContainText("+4.7%");
  await expect(outcomes.getByRole("row", { name: /^24h/ })).toContainText("+9.6%"); // BTC rose 4.9%, so the bearish call beat it by 9.6 points
  await expect(page.getByText(/Reported by the Track Record extension/)).toBeVisible();
  const receipts = page.getByRole("region", { name: "Receipts" });
  await expect(receipts.getByText("/v3/cryptocurrency/quotes/historical", { exact: true }).first()).toBeVisible();
  await expect(receipts.getByText(/sha256 [0-9a-f]{64}/).first()).toBeVisible();

  // Author page and leaderboard: thin records are shown but not ranked.
  await page.getByRole("link", { name: "bob" }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("bob");
  await expect(page.getByText(/Only 1 graded call/)).toBeVisible();

  await page.goto("/leaderboard");
  await expect(page.getByRole("heading", { name: /0 ranked authors, 3 not yet ranked/ })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Influence" })).toBeVisible();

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
  const res = await cron(request, "record", at(31 * HOUR));
  expect(res.status()).toBe(503);
  expect(await res.json()).toMatchObject({ ok: false, error: "CoinMarketCap refused the API key", errorCode: "1004", httpStatus: 402 });

  await page.goto("/judge");
  await expect(page.getByText(/subscription plan has expired/)).toBeVisible();
  await control(request, { keyExpired: false });
});
