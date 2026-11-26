/**
 * Contract tests against responses saved from the live API by `pnpm probe`
 * on 2026-11-26. They pin how the client treats what CoinMarketCap actually
 * returned, not what the docs say it returns.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createCmcClient, isKeyUnusable, keyInfoSchema, RECORDER } from "../src";

// Kept apart from fixtures/ itself, which `pnpm probe` overwrites on every run.
const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/2026-11-26-expired-key");
const raw = (name: string) => readFileSync(resolve(dir, `${name}.json`), "utf8");

/** Serve one saved body with the HTTP status it came with. */
const replay = (name: string, status: number) => {
  let calls = 0;
  const client = createCmcClient({
    apiKey: "test",
    backoffMs: 0,
    fetch: async () => {
      calls++;
      return new Response(raw(name), { status, headers: { "Content-Type": "application/json" } });
    },
  });
  return { client, calls: () => calls };
};

describe("live responses (2026-11-26)", () => {
  it("expired plan: HTTP 402 / error 1004 is a key problem, not retried, with CMC's message kept", async () => {
    const { client, calls } = replay("posts-latest-btc", 402);
    const error = await client.postsLatest(1).catch((e) => e);
    expect(error).toMatchObject({ kind: "plan" });
    expect(error.message).toContain("subscription plan has expired");
    expect(error.receipt).toMatchObject({ httpStatus: 402, errorCode: "1004", creditCount: 0 });
    expect(isKeyUnusable(error)).toBe(true);
    expect(calls()).toBe(1);
  });

  it("the same refusal arrives with error_code as a number or a string; both are handled", async () => {
    expect(JSON.parse(raw("posts-latest-btc")).status.error_code).toBe(1004);
    expect(JSON.parse(raw("quotes-latest")).status.error_code).toBe("1004");
    const error = await replay("quotes-latest", 402).client.quotesLatest([1]).catch((e) => e);
    expect(isKeyUnusable(error)).toBe(true);
  });

  it("key/info still answers 200 on an expired key and carries the warning in status.notice", () => {
    const body = JSON.parse(raw("key-info"));
    expect(keyInfoSchema.safeParse(body).success).toBe(true);
    expect(body.status.notice).toMatch(/expired/i);
  });

  it("trending tokens rejects limit above 5, so the recorder asks for at most 5", async () => {
    expect(JSON.parse(raw("community-trending-token-limit10")).status.error_message).toBe("limit must be an integer between 1 and 5");
    expect(RECORDER.trendingTokens).toBeLessThanOrEqual(5);
    const error = await replay("community-trending-token-limit10", 400).client.trendingTokens(10).catch((e) => e);
    expect(error).toMatchObject({ kind: "http" });
    expect(isKeyUnusable(error)).toBe(false);
  });
});
