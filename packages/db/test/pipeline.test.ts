import { createCmcClient, type ApiReceipt, type Classification } from "@tr/core";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getBadges, getCall, getDataMode, getFeed, getLatestGradedCallId, ingestObservations, getLeaderboard, getOverview, getVerdictScorecard, gradeOnce, openDb, recordOnce, seedDemo, type DbHandle } from "../src";
import { apiReceipts, calls, outcomes, posts, priceSnapshots, verdicts } from "../src/schema";

const T0 = Date.UTC(2026, 10, 24, 12, 0, 0);
const HOUR = 3_600_000;

/** A stand-in for pro-api.coinmarketcap.com whose prices and posts the test controls. */
function fakeCmc(state: { prices: Record<number, number>; posts: Record<number, unknown[]>; blockPosts?: boolean }) {
  const meta: Record<number, { symbol: string; name: string }> = { 1: { symbol: "BTC", name: "Bitcoin" }, 1027: { symbol: "ETH", name: "Ethereum" } };
  const fetchStub: typeof fetch = async (input) => {
    const url = new URL(String(input));
    const ok = (data: unknown) => Response.json({ data, status: { error_code: 0, credit_count: 1 } });
    switch (url.pathname) {
      case "/v3/cryptocurrency/listings/latest":
        return ok(Object.entries(meta).map(([id, m]) => ({ id: Number(id), ...m })));
      case "/v1/community/trending/token":
        return ok([{ cryptocurrency_id: 1027 }]);
      case "/v3/cryptocurrency/quotes/latest":
        // v3 shape, as returned live on 2026-12-01.
        return ok(url.searchParams.get("id")!.split(",").map((id) => ({ id: Number(id), ...meta[Number(id)]!, quote: [{ id: 2781, symbol: "USD", price: state.prices[Number(id)] }] })));
      case "/v1/content/posts/latest":
        if (state.blockPosts) return Response.json({ status: { error_code: 1006, error_message: "plan" } }, { status: 403 });
        return ok({ list: state.posts[Number(url.searchParams.get("id"))] ?? [], last_score: "x" });
      default:
        return new Response("not found", { status: 404 });
    }
  };
  return (onReceipt: (r: ApiReceipt) => Promise<void>) => createCmcClient({ apiKey: "test", fetch: fetchStub, onReceipt, backoffMs: 0 });
}

const post = (id: string, nickname: string, coinId: number, symbol: string, atMs: number, extra: Record<string, unknown> = {}) => ({
  post_id: id,
  owner: { nickname },
  text_content: `${symbol} call ${id}`,
  like_count: "7",
  comment_count: "1",
  post_time: String(atMs),
  currencies: [{ id: coinId, symbol }],
  ...extra,
});

const classified = (direction: "bullish" | "bearish" | null, isCall = true): Classification => ({
  status: "classified",
  isCall: isCall && direction !== null,
  callProbability: isCall ? 0.9 : 0.1,
  newsRepostProbability: 0.1,
  direction,
  directionSource: direction ? "classifier" : null,
  directionProbabilities: { bullish: 0.8, bearish: 0.1, neutral: 0.1 },
  specificity: 2,
  inputTokens: 100,
});

describe("recorder and grader", () => {
  let handle: DbHandle;
  beforeAll(async () => {
    handle = await openDb({ dataDir: "memory://" });
  });
  afterAll(() => handle.close());

  const state = { prices: { 1: 60_000, 1027: 2_000 } as Record<number, number>, posts: {} as Record<number, unknown[]>, blockPosts: false };

  it("starts empty", async () => {
    expect(await getDataMode(handle.db)).toBe("empty");
  });

  it("records posts, snapshots prices, classifies and opens calls", async () => {
    state.posts = {
      1027: [post("p1", "alice", 1027, "ETH", T0), post("p2", "bob", 1027, "ETH", T0), post("p3", "carol", 1027, "ETH", T0)],
      1: [post("p4", "alice", 1, "BTC", T0)],
    };
    const directions: Record<string, Classification> = { "ETH call p1": classified("bullish"), "ETH call p2": classified("bearish"), "ETH call p3": classified(null, false), "BTC call p4": classified("bearish") };
    const stats = await recordOnce(handle.db, { cmc: fakeCmc(state), now: new Date(T0), classify: async (p) => directions[p.text]! });

    expect(stats).toMatchObject({ trackedCoins: 2, snapshots: 2, postsNew: 4, classified: 4, callsCreated: 3, postsEndpointBlocked: false });
    expect(stats.creditsUsed).toBeGreaterThan(0);
    const allCalls = await handle.db.select().from(calls);
    expect(allCalls).toHaveLength(3);
    expect(allCalls.every((c) => c.entryPrice !== null)).toBe(true);
    // No history yet, so nobody can earn a FOLLOW.
    expect((await handle.db.select().from(verdicts)).every((v) => v.label === "NO_RECORD")).toBe(true);
    expect(await getDataMode(handle.db)).toBe("live");
  });

  it("is idempotent: a second pass adds no duplicate posts or calls", async () => {
    const stats = await recordOnce(handle.db, { cmc: fakeCmc(state), now: new Date(T0 + 5 * 60_000), classify: async () => classified("bullish") });
    expect(stats).toMatchObject({ postsSeen: 4, postsNew: 0, callsCreated: 0 });
    expect(await handle.db.select().from(posts)).toHaveLength(4);
    expect(await handle.db.select().from(calls)).toHaveLength(3);
  });

  it("grades nothing before a horizon closes", async () => {
    expect(await gradeOnce(handle.db, { now: new Date(T0 + 30 * 60_000) })).toMatchObject({ graded: 0, missing: 0 });
  });

  it("grades the 1h horizon against the recorded snapshot, with alpha versus BTC", async () => {
    state.prices = { 1: 61_200, 1027: 2_100 }; // BTC +2%, ETH +5%
    state.posts = {};
    await recordOnce(handle.db, { cmc: fakeCmc(state), now: new Date(T0 + HOUR) });
    const stats = await gradeOnce(handle.db, { now: new Date(T0 + HOUR + 60_000) });
    expect(stats.graded).toBe(3);

    const rows = await handle.db.select({ postId: calls.postId, o: outcomes }).from(outcomes).innerJoin(calls, eq(calls.id, outcomes.callId)).where(eq(outcomes.horizon, "1h"));
    const by = Object.fromEntries(rows.map((r) => [r.postId, r.o]));
    expect(by.p1!.result).toBe("hit"); // bullish ETH, +5%
    expect(by.p1!.directionalReturnPct).toBeCloseTo(5);
    expect(by.p1!.alphaVsBtcPct).toBeCloseTo(3); // 5% minus BTC's 2%
    expect(by.p2!.result).toBe("miss"); // bearish ETH
    expect(by.p2!.alphaVsBtcPct).toBeCloseTo(-3);
    expect(by.p4!.result).toBe("miss"); // bearish BTC, +2%
    expect(by.p4!.alphaVsBtcPct).toBeNull(); // BTC has no alpha against itself
  });

  it("marks a closed window with no nearby price as missing, not as zero", async () => {
    const stats = await gradeOnce(handle.db, { now: new Date(T0 + 25 * HOUR) });
    expect(stats.missing).toBe(3);
    const missing = await handle.db.select().from(outcomes).where(eq(outcomes.horizon, "24h"));
    expect(missing.every((o) => o.status === "missing" && o.result === null && o.exitPrice === null)).toBe(true);
  });

  it("flags a plan refusal on the posts endpoint and keeps the snapshot", async () => {
    state.blockPosts = true;
    const before = (await handle.db.select().from(priceSnapshots)).length;
    const stats = await recordOnce(handle.db, { cmc: fakeCmc(state), now: new Date(T0 + 26 * HOUR) });
    expect(stats.postsEndpointBlocked).toBe(true);
    expect((await handle.db.select().from(priceSnapshots)).length).toBeGreaterThan(before);
    state.blockPosts = false;
  });

  it("turns a post with the author's own tag into a call even without a classifier", async () => {
    state.posts = { 1027: [post("p5", "dave", 1027, "ETH", T0 + 27 * HOUR, { bullish: false })] };
    const stats = await recordOnce(handle.db, { cmc: fakeCmc(state), now: new Date(T0 + 27 * HOUR) });
    expect(stats.callsCreated).toBe(1);
    const [c] = await handle.db.select().from(calls).where(eq(calls.postId, "p5"));
    expect(c).toMatchObject({ direction: "bearish", directionSource: "declared_tag" });
  });

  it("links a call to the API receipts behind its numbers", async () => {
    const [c] = await handle.db.select().from(calls).where(eq(calls.postId, "p1"));
    const detail = (await getCall(handle.db, c!.id))!;
    const endpoints = detail.receipts.map((r) => r.endpoint);
    expect(endpoints).toContain("/v1/content/posts/latest");
    expect(endpoints).toContain("/v3/cryptocurrency/quotes/latest");
    expect(detail.receipts.every((r) => /^[0-9a-f]{64}$/.test(r.bodySha256))).toBe(true);
    expect((await handle.db.select().from(apiReceipts)).length).toBeGreaterThan(5);
  });

  it("serves the feed, overview and extension badges", async () => {
    expect((await getFeed(handle.db)).map((f) => f.postId)).toContain("p1");
    expect(await getOverview(handle.db)).toMatchObject({ posts: 5, calls: 4 });
    const badges = await getBadges(handle.db, ["alice", "nobody"], ["p1"]);
    expect(badges.authors.map((a) => a.nickname)).toEqual(["alice"]);
    expect(badges.posts[0]).toMatchObject({ postId: "p1", label: "NO_RECORD" });
  });
});

describe("demo seed", () => {
  it("builds a labelled demo dataset through the real pipeline, without look-ahead", async () => {
    const handle = await openDb({ dataDir: "memory://" });
    const result = await seedDemo(handle.db, { days: 6, now: new Date(T0) });
    expect(result.calls).toBeGreaterThan(100);
    expect(await getDataMode(handle.db)).toBe("demo");

    const board = await getLeaderboard(handle.db);
    expect(board.some((r) => r.ranked)).toBe(true);
    // Ranked rows come first and are ordered by the Wilson lower bound.
    const ranked = board.filter((r) => r.ranked).map((r) => r.wilsonLower!);
    expect(ranked).toEqual([...ranked].sort((a, b) => b - a));

    // Day-one calls were issued before anything was graded, so none can be FOLLOW or FADE.
    const all = await handle.db.select({ postTime: calls.postTime, label: verdicts.label }).from(calls).innerJoin(verdicts, eq(verdicts.callId, calls.id));
    const firstDay = all.filter((f) => f.postTime.getTime() < T0 - 5 * 24 * HOUR);
    expect(firstDay.length).toBeGreaterThan(0);
    expect(firstDay.every((f) => f.label === "NO_RECORD")).toBe(true);
    // Later on, with records built up, the engine does issue other labels.
    expect(new Set(all.map((f) => f.label)).size).toBeGreaterThan(1);

    // The newest calls are still open, so the latest graded call is an older one.
    const latestGraded = await getLatestGradedCallId(handle.db);
    expect(latestGraded).not.toBeNull();
    expect(latestGraded!).toBeLessThan(Math.max(...(await handle.db.select({ id: calls.id }).from(calls)).map((c) => c.id)));

    const scorecard = await getVerdictScorecard(handle.db);
    expect(scorecard.length).toBeGreaterThan(0);
    await handle.close();
  }, 120_000);
});

describe("extension observations", () => {
  const NOW = new Date("2026-12-01T12:00:00.000Z");
  const HOUR_MS = 3_600_000;
  // Deterministic prices: ETH compounds 1% per hour (log-linear, never negative), BTC is flat.
  const priceAt = (coinId: number, t: number) => (coinId === 1 ? 60_000 : 2_000 * Math.exp(0.01 * ((t - NOW.getTime()) / HOUR_MS)));
  const META: Record<number, { symbol: string; name: string }> = { 1: { symbol: "BTC", name: "Bitcoin" }, 1027: { symbol: "ETH", name: "Ethereum" } };

  function historyCmc(log: string[]) {
    const fetchStub: typeof fetch = async (input) => {
      const url = new URL(String(input));
      log.push(url.pathname);
      if (url.pathname !== "/v3/cryptocurrency/quotes/historical") return new Response("nope", { status: 404 });
      const start = Date.parse(url.searchParams.get("time_start")!);
      const end = Date.parse(url.searchParams.get("time_end")!);
      const data: Record<string, unknown> = {};
      for (const id of url.searchParams.get("id")!.split(",").map(Number)) {
        if (!META[id]) continue; // unknown coins simply do not come back
        const quotes = [];
        for (let t = Math.ceil(start / 300_000) * 300_000; t <= end; t += 300_000) quotes.push({ timestamp: new Date(t).toISOString(), quote: { USD: { price: priceAt(id, t) } } });
        data[id] = { id, ...META[id], quotes };
      }
      return Response.json({ data, status: { error_code: 0, credit_count: 1 } });
    };
    return (onReceipt: (r: ApiReceipt) => Promise<void>) => createCmcClient({ apiKey: "test", fetch: fetchStub, onReceipt, backoffMs: 0 });
  }

  const obs = (postId: string, handle: string, ageText: string, declaredTag: "bullish" | "bearish" | null, coinIds = [1027]) => ({
    postId,
    handle,
    displayName: handle,
    coinIds,
    declaredTag,
    ageText,
    excerpt: `${handle} on ETH`,
    influenceScore: 120,
  });

  let handle: DbHandle;
  beforeAll(async () => {
    handle = await openDb({ dataDir: "memory://" });
  });
  afterAll(() => handle.close());

  it("stores reports, rejects what it cannot place, and prices each post from CMC history", async () => {
    const log: string[] = [];
    const stats = await ingestObservations(handle.db, {
      cmc: historyCmc(log),
      now: NOW,
      observations: [
        obs("5001", "alice", "2h", "bullish"),
        obs("5001", "alice", "2h", "bullish"), // same post twice in one batch
        obs("5002", "bob", "Nov 17", "bearish"),
        obs("5003", "carol", "sometime", "bullish"),
        obs("5004", "dave", "1h", "bullish", [999999]),
        obs("5005", "erin", "3h", null), // no tag and no classifier: stays pending
      ],
    });
    expect(stats).toMatchObject({ received: 6, accepted: 3, callsCreated: 2 }); // alice, bob, erin
    expect(stats.rejected).toEqual([
      { postId: "5003", reason: "unreadable_age" },
      { postId: "5004", reason: "unknown_coin" },
    ]);
    expect(log.every((p) => p === "/v3/cryptocurrency/quotes/historical")).toBe(true);

    const [alice] = await handle.db.select().from(calls).where(eq(calls.postId, "5001"));
    // "2h" -> 2.5 h before the report; ETH then was 2000 * e^-0.025.
    expect(alice!.postTime.toISOString()).toBe("2026-12-01T09:30:00.000Z");
    expect(alice!.entryPrice).toBeCloseTo(2000 * Math.exp(-0.025), 6);
    expect(alice!.drift1hPct).toBeCloseTo((Math.exp(0.01) - 1) * 100, 6);
    const [alicePost] = await handle.db.select().from(posts).where(eq(posts.id, "5001"));
    expect(alicePost).toMatchObject({ source: "extension", ageText: "2h", timeErrorMs: 30 * 60_000 });

    const detail = (await getCall(handle.db, alice!.id))!;
    expect(detail.receipts.map((r) => r.endpoint)).toContain("/v3/cryptocurrency/quotes/historical");
  });

  it("first report wins: a later report cannot change a post", async () => {
    const stats = await ingestObservations(handle.db, { cmc: historyCmc([]), now: new Date(NOW.getTime() + HOUR_MS), observations: [obs("5001", "mallory", "5m", "bearish")] });
    expect(stats).toMatchObject({ accepted: 0, duplicates: 1, callsCreated: 0 });
    const [c] = await handle.db.select().from(calls).where(eq(calls.postId, "5001"));
    expect(c).toMatchObject({ direction: "bullish", postTime: new Date("2026-12-01T09:30:00.000Z") });
  });

  it("grades from CMC history and skips horizons the time error makes meaningless", async () => {
    const graded = await gradeOnce(handle.db, { now: new Date(NOW.getTime() + 30 * HOUR_MS), cmc: historyCmc([]) });
    const rows = await handle.db.select({ postId: calls.postId, o: outcomes }).from(outcomes).innerJoin(calls, eq(calls.id, outcomes.callId));
    const by = (postId: string, h: string) => rows.find((r) => r.postId === postId && r.o.horizon === h)?.o;

    // alice: "2h" (±30 min) -> no 1h grade; 24h graded against flat BTC.
    expect(by("5001", "1h")).toMatchObject({ status: "skipped" });
    expect(by("5001", "24h")).toMatchObject({ status: "graded", result: "hit" });
    expect(by("5001", "24h")!.directionalReturnPct).toBeCloseTo((Math.exp(0.24) - 1) * 100, 6);
    // bob: "Nov 17" (±14 h) -> only the 7d horizon may be graded.
    expect(by("5002", "1h")).toMatchObject({ status: "skipped" });
    expect(by("5002", "24h")).toMatchObject({ status: "skipped" });
    expect(by("5002", "7d")).toMatchObject({ status: "graded", result: "miss" }); // bearish while ETH rose
    expect(graded.skipped).toBe(3);
  });

  it("serves badges by the handle the page shows", async () => {
    const badges = await getBadges(handle.db, ["alice", "bob"], ["5001"]);
    expect(badges.authors.map((a) => a.nickname).sort()).toEqual(["alice", "bob"]);
    expect(badges.posts[0]).toMatchObject({ postId: "5001" });
  });
});
