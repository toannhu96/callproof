import { beforeEach, describe, expect, it } from "vitest";
import { annotate } from "../lib/annotate";
import { parseBadgeResponse } from "../lib/api";
import { BADGE_ATTR, findPostCards, handleFromHref } from "../lib/selectors";
import { FEED, post } from "./fixture";

const API = "https://example.test";
const badges = () => [...document.querySelectorAll(`[${BADGE_ATTR}="badge"]`)] as HTMLElement[];
const textOf = (host: HTMLElement) => host.shadowRoot!.textContent!.replace(/\s+/g, " ");

/** Stand-in API: GET /badges answers with `body`; POST /observations is recorded and acknowledged. */
const respond = (body: unknown, calls: string[] = [], reports: unknown[] = []) =>
  (async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url).includes("/api/v1/observations")) {
      reports.push(JSON.parse(String(init?.body)));
      return Response.json({ ok: true });
    }
    calls.push(String(url));
    return Response.json(body);
  }) as typeof fetch;

beforeEach(() => {
  document.body.innerHTML = FEED;
});

describe("selectors", () => {
  it("reads the handle from a profile URL", () => {
    expect(handleFromHref("/community/profile/CryptoFeedNews/?source_entry=Community")).toBe("CryptoFeedNews");
    expect(handleFromHref("https://coinmarketcap.com/community/profile/a%20b/")).toBe("a b");
    expect(handleFromHref("/community/topics/Bitcoin/")).toBeNull();
  });

  it("finds one card per post with its author, tag, post id, coins and influence score", () => {
    const cards = findPostCards();
    expect(cards.map((c) => c.handle)).toEqual(["CryptoFeedNews", "0xZeno", "quiet_one"]);
    // "Nov 17" sits right before "107.02 Influence Score" on the page and must not run into the number.
    expect(cards[0]).toMatchObject({ displayName: "Crypto Feed News", declaredTag: "bearish", postId: "371234567", influenceScore: 107.02, coinIds: [1] });
    // With a tag, the badge goes beside it; without one, on its own line under the Influence Score.
    expect(cards[0]!.placement).toBe("inline");
    expect(cards[0]!.anchor.textContent).toContain("Bearish");
    expect(cards[2]).toMatchObject({ placement: "block", position: "beforebegin" });
    expect(cards[2]!.anchor.dataset.id).toContain("EmojiSelectContainer-");
    expect(cards[1]).toMatchObject({ declaredTag: "bullish", influenceScore: 125.34 });
    expect(cards[2]).toMatchObject({ declaredTag: null, postId: null, influenceScore: 1204.5 });
  });

  it("does not mistake the word in a post body for the author's tag", () => {
    document.body.innerHTML = post({ handle: "x", name: "X", score: "1", text: "bearish", postId: "1" });
    expect(findPostCards()[0]!.declaredTag).toBeNull();
  });

  it("falls back to profile links when the page's test hooks are gone", () => {
    document.body.innerHTML = `<div>${post({ handle: "a", name: "A", score: "12.5", text: "one", tag: "Bullish", hooks: false })}${post({ handle: "b", name: "B", score: "1", text: "two", hooks: false })}</div>`;
    const cards = findPostCards();
    expect(cards.map((c) => c.handle)).toEqual(["a", "b"]);
    expect(cards[0]).toMatchObject({ displayName: "A", declaredTag: "bullish", influenceScore: 12.5, postId: null });
  });
});

describe("annotate", () => {
  const body = {
    authors: [
      { id: 7, nickname: "CryptoFeedNews", decided: 40, hits: 26, hitRate: 0.65, ranked: true },
      { id: 9, nickname: "CryptoZeno", decided: 4, hits: 1, hitRate: 0.25, ranked: false },
    ],
    posts: [{ postId: "371234567", callId: 11, label: "FOLLOW" }],
  };

  it("reports visible posts in one batch, then makes one badge request", async () => {
    const calls: string[] = [];
    const reports: { observations: Record<string, unknown>[] }[] = [];
    expect(await annotate(API, document, respond(body, calls, reports) as typeof fetch)).toBe(3);
    expect(calls).toHaveLength(1);
    // The third card has no post id, so only two posts are reported.
    expect(reports).toHaveLength(1);
    expect(reports[0]!.observations).toEqual([
      { postId: "371234567", handle: "CryptoFeedNews", displayName: "Crypto Feed News", coinIds: [1], declaredTag: "bearish", ageText: "Nov 17", excerpt: "BTC faced renewed selling pressure. A bearish week ahead?", influenceScore: 107.02 },
      { postId: "371234999", handle: "0xZeno", displayName: "CryptoZeno", coinIds: [1], declaredTag: "bullish", ageText: "2h", excerpt: "I won't bet against the odds. Still bullish.", influenceScore: 125.34 },
    ]);
    const url = new URL(calls[0]!);
    expect(url.pathname).toBe("/api/v1/badges");
    expect(url.searchParams.get("authors")!.split(",")).toEqual(expect.arrayContaining(["CryptoFeedNews", "Crypto Feed News", "0xZeno", "CryptoZeno"]));
    expect(url.searchParams.get("posts")).toBe("371234567,371234999");

    const [first, second, third] = badges();
    expect(textOf(first!)).toContain("65% right");
    expect(textOf(first!)).toContain("26/40 calls");
    // Sits in the tag row, never in the author-name row that the Follow button overlaps.
    expect(first!.previousElementSibling!.textContent).toContain("Bearish");
    expect(first!.closest("section")!.querySelector("a")!.parentElement!.querySelector(`[${BADGE_ATTR}]`)).toBeNull();
    expect(textOf(first!)).toContain("Follow");
    expect(first!.shadowRoot!.querySelector("a")!.href).toBe(`${API}/author/7`);
    // Matched by display name when the handle is not the API nickname.
    expect(textOf(second!)).toContain("25% right");
    expect(second!.shadowRoot!.querySelector("a")!.getAttribute("aria-label")).toContain("too few to rank");
    expect(textOf(third!)).toContain("No track record yet");
    // No tag row on this post: the badge takes its own line directly above the reactions.
    expect(third!.dataset.placement).toBe("block");
    expect((third!.nextElementSibling as HTMLElement).dataset.id).toContain("EmojiSelectContainer-");
  });

  it("sends nothing when the viewer turned sharing off", async () => {
    const reports: unknown[] = [];
    expect(await annotate(API, document, respond(body, [], reports) as typeof fetch, { share: false })).toBe(3);
    expect(reports).toEqual([]);
  });

  it("still shows badges when reporting fails", async () => {
    const flaky = (async (url: RequestInfo | URL) =>
      String(url).includes("/observations") ? new Response("down", { status: 503 }) : Response.json(body)) as typeof fetch;
    expect(await annotate(API, document, flaky)).toBe(3);
    expect(badges()).toHaveLength(3);
  });

  it("does not badge the same post twice", async () => {
    await annotate(API, document, respond(body));
    const calls: string[] = [];
    expect(await annotate(API, document, respond(body, calls))).toBe(0);
    expect(calls).toHaveLength(0);
    expect(badges()).toHaveLength(3);
  });

  it("badges only the new posts after more are loaded", async () => {
    await annotate(API, document, respond(body));
    document.querySelector(".feed")!.insertAdjacentHTML("beforeend", post({ handle: "late", name: "Late", score: "3", text: "new post" }));
    const calls: string[] = [];
    expect(await annotate(API, document, respond({ authors: [], posts: [] }, calls))).toBe(1);
    expect(new URL(calls[0]!).searchParams.get("authors")).toBe("late,Late");
    expect(badges()).toHaveLength(4);
  });

  it("leaves the page untouched when the API fails, and can retry", async () => {
    const before = document.body.innerHTML;
    const failing = (async () => new Response("down", { status: 503 })) as typeof fetch;
    expect(await annotate(API, document, failing)).toBe(0);
    expect(document.body.innerHTML).toBe(before);
    expect(await annotate(API, document, respond(body))).toBe(3);
  });

  it("never interprets API text as HTML", async () => {
    const evil = { authors: [{ id: 1, nickname: "quiet_one", decided: 12, hits: 6, hitRate: 0.5, ranked: true }], posts: [] };
    await annotate(API, document, respond(evil));
    expect(document.querySelector("img[onerror]")).toBeNull();
    expect(parseBadgeResponse({ authors: [{ id: "<img onerror=x>", nickname: 1 }], posts: [{ postId: "1", callId: 1, label: "BUY NOW" }] })).toEqual({ authors: [], posts: [] });
    expect(parseBadgeResponse("nope")).toEqual({ authors: [], posts: [] });
  });
});
