import { describe, expect, it } from "vitest";
import {
  buildAuthorRecord,
  buildDecisionRequest,
  classifyPost,
  classifyResult,
  createCmcClient,
  CmcError,
  decideVerdict,
  EMPTY_RECORD,
  extractCoinIds,
  gradeCall,
  interpretDecision,
  isRanked,
  parsePostTime,
  priceAt,
  readDeclaredTag,
  receiptToCurl,
  wilsonInterval,
  type AuthorRecord,
  type DecisionResponse,
  type Outcome,
} from "../src";

const outcome = (result: Outcome["result"], ret = 1, alpha: number | null = 0.5) => ({ result, directionalReturnPct: ret, alphaVsBtcPct: alpha });
const recordOf = (hits: number, misses: number): AuthorRecord =>
  buildAuthorRecord([...Array(hits).fill(outcome("hit", 2)), ...Array(misses).fill(outcome("miss", -2))]);

describe("wilsonInterval", () => {
  it("matches a hand-checked value (8 of 10, z=1.96)", () => {
    const w = wilsonInterval(8, 10)!;
    expect(w.lower).toBeCloseTo(0.4902, 3);
    expect(w.upper).toBeCloseTo(0.9433, 3);
  });
  it("ranks 60/80 above 3/3", () => {
    expect(wilsonInterval(60, 80)!.lower).toBeGreaterThan(wilsonInterval(3, 3)!.lower);
  });
  it("returns null with no trials and rejects impossible counts", () => {
    expect(wilsonInterval(0, 0)).toBeNull();
    expect(() => wilsonInterval(5, 3)).toThrow(RangeError);
  });
  it("stays within 0..1 at the extremes", () => {
    expect(wilsonInterval(0, 50)!.lower).toBe(0);
    expect(wilsonInterval(50, 50)!.upper).toBe(1);
  });
});

describe("buildAuthorRecord", () => {
  it("excludes flat outcomes from the hit rate but counts them as graded", () => {
    const r = buildAuthorRecord([outcome("hit"), outcome("hit"), outcome("miss"), outcome("flat", 0.1)]);
    expect(r).toMatchObject({ graded: 4, hits: 2, misses: 1, flats: 1 });
    expect(r.hitRate).toBeCloseTo(2 / 3);
  });
  it("ignores missing alpha when averaging", () => {
    const r = buildAuthorRecord([outcome("hit", 4, 2), outcome("hit", 2, null)]);
    expect(r.meanAlphaPct).toBe(2);
    expect(r.meanDirectionalReturnPct).toBe(3);
  });
  it("has null rates when empty and is unranked below the minimum", () => {
    expect(EMPTY_RECORD.hitRate).toBeNull();
    expect(isRanked(recordOf(5, 4))).toBe(false);
    expect(isRanked(recordOf(6, 4))).toBe(true);
  });
});

describe("priceAt", () => {
  const pts = [0, 5, 10, 15].map((m) => ({ ts: m * 60_000, priceUsd: 100 + m }));
  it("picks the nearest snapshot", () => {
    expect(priceAt(pts, 6 * 60_000)!.priceUsd).toBe(105);
    expect(priceAt(pts, 8 * 60_000)!.priceUsd).toBe(110);
  });
  it("returns null outside the tolerance instead of a distant price", () => {
    expect(priceAt(pts, 60 * 60_000)).toBeNull();
    expect(priceAt([], 0)).toBeNull();
  });
});

describe("gradeCall", () => {
  it("credits a bearish call when the price falls", () => {
    const o = gradeCall({ horizon: "24h", direction: "bearish", entryPrice: 100, exitPrice: 90 });
    expect(o.rawReturnPct).toBeCloseTo(-10);
    expect(o.directionalReturnPct).toBeCloseTo(10);
    expect(o.result).toBe("hit");
    expect(o.alphaVsBtcPct).toBeNull();
  });
  it("subtracts the market: a bullish alt call that only matched BTC has no alpha", () => {
    const o = gradeCall({ horizon: "24h", direction: "bullish", entryPrice: 1, exitPrice: 1.05, btcEntryPrice: 60000, btcExitPrice: 63000 });
    expect(o.directionalReturnPct).toBeCloseTo(5);
    expect(o.alphaVsBtcPct).toBeCloseTo(0);
  });
  it("gives a bearish call positive alpha when the coin fell more than BTC", () => {
    const o = gradeCall({ horizon: "24h", direction: "bearish", entryPrice: 100, exitPrice: 90, btcEntryPrice: 100, btcExitPrice: 97 });
    expect(o.alphaVsBtcPct).toBeCloseTo(7);
  });
  it("treats tiny moves as flat and rejects a zero entry price", () => {
    expect(classifyResult(0.1)).toBe("flat");
    expect(classifyResult(-0.3)).toBe("miss");
    expect(() => gradeCall({ horizon: "1h", direction: "bullish", entryPrice: 0, exitPrice: 1 })).toThrow(RangeError);
  });
});

describe("decideVerdict", () => {
  const base = { direction: "bullish" as const, drift1hPct: 0, drift24hPct: 0, specificity: 2 };
  it("says NO_RECORD with nothing graded and SKIP on a thin record", () => {
    expect(decideVerdict({ ...base, record: EMPTY_RECORD }).label).toBe("NO_RECORD");
    const thin = decideVerdict({ ...base, record: recordOf(4, 0) });
    expect(thin).toMatchObject({ label: "SKIP", reasons: ["thin_record"] });
  });
  it("FOLLOWs a reliably good author", () => {
    expect(decideVerdict({ ...base, record: recordOf(40, 10) }).label).toBe("FOLLOW");
  });
  it("FADEs a reliably wrong author", () => {
    expect(decideVerdict({ ...base, record: recordOf(5, 35) })).toMatchObject({ label: "FADE", reasons: ["reliably_wrong"] });
  });
  it("downgrades a good author's late call to SKIP", () => {
    const v = decideVerdict({ ...base, record: recordOf(40, 10), drift24hPct: 20 });
    expect(v.label).toBe("SKIP");
    expect(v.reasons).toContain("late_call");
  });
  it("does not call a bearish post late because the price rose", () => {
    const v = decideVerdict({ ...base, direction: "bearish", record: recordOf(40, 10), drift24hPct: 20 });
    expect(v.label).toBe("FOLLOW");
  });
  it("SKIPs a good author's vague post and a coin-flip record", () => {
    expect(decideVerdict({ ...base, record: recordOf(40, 10), specificity: 0.4 }).reasons).toContain("vague_call");
    expect(decideVerdict({ ...base, record: recordOf(26, 24) })).toMatchObject({ label: "SKIP", reasons: ["mixed_record"] });
  });
  it("still decides when drift and specificity are unknown", () => {
    expect(decideVerdict({ direction: "bullish", drift1hPct: null, drift24hPct: null, specificity: null, record: recordOf(40, 10) }).label).toBe("FOLLOW");
  });
});

describe("classifier", () => {
  const post = { text: "BTC to 80k by Friday", taggedSymbols: ["BTC"], declaredTag: null };
  const response = (over: Partial<Record<string, unknown>> = {}): DecisionResponse => ({
    model: "gpt-6-luna",
    usage: { input_tokens: 120 },
    answers: [
      { type: "predicate", name: "is_call", probability: 0.92 },
      {
        type: "choice",
        name: "direction",
        choice: "bullish",
        confidence: 0.9,
        probabilities: [
          { value: "bullish", probability: 0.93 },
          { value: "bearish", probability: 0.03 },
          { value: "neutral", probability: 0.04 },
        ],
      },
      { type: "score", name: "specificity", score: 2.8, confidence: 0.8, probabilities: [] },
      { type: "predicate", name: "is_news_repost", probability: 0.05 },
      ...((over.extra as []) ?? []),
    ].map((a) => (over[a.name as string] ? (over[a.name as string] as never) : a)) as DecisionResponse["answers"],
  });

  it("builds four uniquely named questions and passes the post as JSON data", () => {
    const req = buildDecisionRequest(post);
    expect(req.questions.map((q) => q.name)).toEqual(["is_call", "direction", "specificity", "is_news_repost"]);
    expect(req.input[0]!.content[1]).toMatchObject({ type: "input_json", data: { post_text: post.text } });
  });
  it("accepts a clear call", () => {
    const c = interpretDecision(response(), post);
    expect(c).toMatchObject({ status: "classified", isCall: true, direction: "bullish", directionSource: "classifier", specificity: 2.8, inputTokens: 120 });
  });
  it("prefers the author's declared tag over the model", () => {
    const c = interpretDecision(response(), { ...post, declaredTag: "bearish" });
    expect(c).toMatchObject({ direction: "bearish", directionSource: "declared_tag" });
  });
  it("rejects news reposts and neutral posts", () => {
    expect(interpretDecision(response({ is_news_repost: { type: "predicate", name: "is_news_repost", probability: 0.9 } }), post).isCall).toBe(false);
    const neutral = { type: "choice", name: "direction", choice: "neutral", confidence: 0.8, probabilities: [] };
    expect(interpretDecision(response({ direction: neutral }), post)).toMatchObject({ isCall: false, direction: null });
  });
  it("marks a refusal as unclassified, not as 'not a call'", () => {
    const c = interpretDecision(response({ is_call: { type: "refusal", name: "is_call" } }), post);
    expect(c.status).toBe("unclassified");
  });
  it("returns unclassified on HTTP errors and malformed bodies", async () => {
    const bad = await classifyPost(post, { apiKey: "k", fetch: async () => new Response("nope", { status: 500 }) });
    expect(bad.status).toBe("unclassified");
    const malformed = await classifyPost(post, { apiKey: "k", fetch: async () => Response.json({ answers: "x" }) });
    expect(malformed.status).toBe("unclassified");
    const ok = await classifyPost(post, { apiKey: "k", fetch: async () => Response.json(response()) });
    expect(ok.isCall).toBe(true);
  });
});

describe("cmc client", () => {
  const okBody = { data: { list: [], last_score: "1" }, status: { error_code: 0, credit_count: 0 } };
  it("sends the key header, records a receipt and parses the body", async () => {
    const receipts: unknown[] = [];
    let seen: Request | null = null;
    const client = createCmcClient({
      apiKey: "secret",
      onReceipt: (r) => void receipts.push(r),
      fetch: async (url, init) => {
        seen = new Request(url as string, init);
        return Response.json(okBody);
      },
    });
    const { data, receipt } = await client.postsLatest(1);
    expect(seen!.headers.get("X-CMC_PRO_API_KEY")).toBe("secret");
    expect(seen!.url).toContain("/v1/content/posts/latest?id=1");
    expect(data.data.list).toEqual([]);
    expect(receipt).toMatchObject({ httpStatus: 200, creditCount: 0, attempts: 1 });
    expect(receipt.bodySha256).toMatch(/^[0-9a-f]{64}$/);
    expect(receipts).toHaveLength(1);
  });
  it("retries 429 then succeeds", async () => {
    let calls = 0;
    const client = createCmcClient({
      apiKey: "k",
      backoffMs: 0,
      fetch: async () => (++calls === 1 ? Response.json({ status: { error_code: 1008 } }, { status: 429 }) : Response.json(okBody)),
    });
    const { receipt } = await client.postsLatest(1);
    expect(calls).toBe(2);
    expect(receipt.attempts).toBe(2);
  });
  it("does not retry a plan refusal and labels it", async () => {
    let calls = 0;
    const client = createCmcClient({
      apiKey: "k",
      backoffMs: 0,
      fetch: async () => {
        calls++;
        return Response.json({ status: { error_code: 1006, error_message: "plan" } }, { status: 403 });
      },
    });
    await expect(client.postsLatest(1)).rejects.toMatchObject({ kind: "plan" });
    expect(calls).toBe(1);
  });
  it("treats HTTP 200 with a non-zero error_code as an error", async () => {
    const client = createCmcClient({ apiKey: "k", fetch: async () => Response.json({ status: { error_code: 500 } }) });
    await expect(client.postsLatest(1)).rejects.toBeInstanceOf(CmcError);
  });
  it("reports a schema mismatch rather than passing bad data on", async () => {
    const client = createCmcClient({ apiKey: "k", fetch: async () => Response.json({ data: { list: "oops" }, status: { error_code: 0 } }) });
    await expect(client.postsLatest(1)).rejects.toMatchObject({ kind: "schema" });
  });
  it("prints a curl line without the key", () => {
    const curl = receiptToCurl({ endpoint: "/v1/content/posts/latest", params: { id: "1" } });
    expect(curl).toContain("$CMC_PRO_API_KEY");
    expect(curl).toContain("/v1/content/posts/latest?id=1");
  });
});

describe("helpers", () => {
  it("parses post times in seconds, milliseconds and ISO", () => {
    expect(parsePostTime("1795400000")).toBe(1795400000000);
    expect(parsePostTime("1795400000000")).toBe(1795400000000);
    expect(parsePostTime("2026-11-24T00:00:00.000Z")).toBe(Date.UTC(2026, 10, 24));
    expect(parsePostTime("yesterday")).toBeNull();
  });
  it("reads a declared tag only when it is unambiguous", () => {
    expect(readDeclaredTag({ bullish: true })).toBe("bullish");
    expect(readDeclaredTag({ sentiment: "Bearish" })).toBe("bearish");
    expect(readDeclaredTag({ sentiment: 2 })).toBeNull();
    expect(readDeclaredTag({})).toBeNull();
  });
  it("finds coin ids in an undocumented trending payload", () => {
    expect(extractCoinIds([{ cryptocurrency_id: 1 }, { token: { id: 1027 } }]).sort()).toEqual([1, 1027]);
    expect(extractCoinIds(null)).toEqual([]);
  });
});
