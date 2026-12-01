import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createCmcClient, horizonAllowed, HORIZONS, observationsRequestSchema, parseAge, quotesHistoricalSchema, quotesLatestSchema } from "../src";

const NOW = new Date("2026-12-01T12:00:00.000Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const ms = (key: string) => HORIZONS.find((h) => h.key === key)!.ms;

describe("parseAge", () => {
  it("places a relative age in the middle of its rounding window", () => {
    expect(parseAge("2h", NOW)).toEqual({ postTime: new Date(NOW.getTime() - 2.5 * HOUR), errorMs: 30 * MIN });
    expect(parseAge("· 15m", NOW)).toEqual({ postTime: new Date(NOW.getTime() - 15.5 * MIN), errorMs: 30_000 });
    expect(parseAge("3d", NOW)!.errorMs).toBe(12 * HOUR);
    expect(parseAge("just now", NOW)).toEqual({ postTime: NOW, errorMs: MIN });
    // Spelled-out units, as the live page showed them on 2026-12-01.
    expect(parseAge("15 minutes", NOW)).toEqual(parseAge("15m", NOW));
    expect(parseAge("1 hour", NOW)).toEqual(parseAge("1h", NOW));
    expect(parseAge("3 days ago", NOW)).toEqual(parseAge("3d", NOW));
  });
  it("reads calendar dates, rolling a future month back a year", () => {
    expect(parseAge("Nov 17", NOW)).toEqual({ postTime: new Date("2026-11-17T12:00:00.000Z"), errorMs: 14 * HOUR });
    expect(parseAge("Dec 25", NOW)!.postTime.toISOString()).toBe("2025-12-25T12:00:00.000Z");
    expect(parseAge("Mar 3, 2025", NOW)!.postTime.toISOString()).toBe("2025-03-03T12:00:00.000Z");
  });
  it("refuses what it cannot read rather than guessing", () => {
    for (const bad of ["", "yesterday", "Foo 3", "Nov 40", "2027-01-01", "5 weeks", "2 months"]) expect(parseAge(bad, NOW)).toBeNull();
  });
});

describe("horizonAllowed", () => {
  it("grades a horizon only when the time error is at most a quarter of it", () => {
    const hours = 30 * MIN; // "3h"
    expect(horizonAllowed(ms("1h"), hours)).toBe(false);
    expect(horizonAllowed(ms("24h"), hours)).toBe(true);
    const date = 14 * HOUR; // "Nov 17"
    expect(horizonAllowed(ms("24h"), date)).toBe(false);
    expect(horizonAllowed(ms("7d"), date)).toBe(true);
    expect(horizonAllowed(ms("1h"), 0)).toBe(true);
  });
});

describe("observation validation", () => {
  const ok = { postId: "381200864", handle: "CryptoAndy_", coinIds: [1], declaredTag: "bullish", ageText: "2h", excerpt: "x", influenceScore: 132.3 };
  it("accepts a well-formed report", () => {
    expect(observationsRequestSchema.safeParse({ observations: [ok] }).success).toBe(true);
  });
  it("rejects malformed or oversized reports", () => {
    const bad = (patch: Record<string, unknown>) => observationsRequestSchema.safeParse({ observations: [{ ...ok, ...patch }] }).success;
    expect(bad({ postId: "abc" })).toBe(false);
    expect(bad({ handle: "<script>" })).toBe(false);
    expect(bad({ coinIds: [] })).toBe(false);
    expect(bad({ declaredTag: "moon" })).toBe(false);
    expect(bad({ excerpt: "x".repeat(601) })).toBe(false);
    expect(observationsRequestSchema.safeParse({ observations: Array(51).fill(ok) }).success).toBe(false);
  });
});

describe("historical quotes (live response, Startup plan, 2026-12-01)", () => {
  const raw = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/2026-12-01-startup/quotes-historical-5m.json"), "utf8");
  it("parses every coin's 5-minute points", () => {
    const parsed = quotesHistoricalSchema.parse(JSON.parse(raw));
    const btc = parsed.data["1"]!;
    expect(btc.symbol).toBe("BTC");
    expect(btc.quotes.length).toBeGreaterThan(2);
    const [a, b] = btc.quotes;
    expect(Date.parse(b!.timestamp) - Date.parse(a!.timestamp)).toBe(5 * MIN);
    expect(a!.quote.USD!.price).toBeGreaterThan(0);
  });
  it("is requested with ids, window and interval in one call", async () => {
    let url = "";
    const client = createCmcClient({ apiKey: "k", fetch: async (u) => ((url = String(u)), new Response(raw, { status: 200 })) });
    await client.quotesHistorical([1, 1027], new Date("2026-12-01T11:20:00Z"), new Date("2026-12-01T11:40:00Z"));
    const q = new URL(url).searchParams;
    expect(new URL(url).pathname).toBe("/v3/cryptocurrency/quotes/historical");
    expect(Object.fromEntries(q)).toMatchObject({ id: "1,1027", interval: "5m", convert: "USD", time_start: "2026-12-01T11:20:00.000Z" });
  });
});

describe("latest quotes (live v3 response, 2026-12-01)", () => {
  const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/2026-12-01-startup");
  it("reads the list-shaped v3 response into one USD price per coin", () => {
    const parsed = quotesLatestSchema.parse(JSON.parse(readFileSync(resolve(dir, "quotes-latest-v3.json"), "utf8")));
    expect(parsed.prices.map((p) => p.symbol)).toEqual(["BTC", "ETH"]);
    expect(parsed.prices.every((p) => typeof p.priceUsd === "number" && p.priceUsd! > 0)).toBe(true);
  });
  it("still reads the older currency-keyed shape", () => {
    const parsed = quotesLatestSchema.parse({ data: { "1": { id: 1, symbol: "BTC", quote: { USD: { price: 5 } } } }, status: { error_code: 0 } });
    expect(parsed.prices).toEqual([{ id: 1, symbol: "BTC", name: null, slug: null, priceUsd: 5 }]);
  });
});
