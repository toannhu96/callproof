import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createCmcClient, horizonAllowed, HORIZONS, quotesHistoricalSchema, quotesLatestSchema } from "../src";

const NOW = new Date("2026-12-01T12:00:00.000Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const ms = (key: string) => HORIZONS.find((h) => h.key === key)!.ms;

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
