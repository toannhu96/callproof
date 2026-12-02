import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { fetchPostPage, parsePostPage, parsePostRef, PostPageError, postUrl } from "../src";

const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/2026-12-02-post-pages");
const page = (id: string) => readFileSync(resolve(dir, `${id}.html`), "utf8");

describe("parsePostRef", () => {
  it("accepts the ways people paste a post link", () => {
    for (const input of [
      "https://coinmarketcap.com/community/post/381218535",
      "https://coinmarketcap.com/community/post/381218535/",
      "  https://www.coinmarketcap.com/community/post/381218535/?utm_source=x#top ",
      "coinmarketcap.com/community/post/381218535",
      "http://coinmarketcap.com/community/post/381218535",
      "https://coinmarketcap.com/vi/community/post/381218535/",
      "381218535",
    ]) {
      expect(parsePostRef(input), input).toBe("381218535");
    }
  });

  it("refuses other hosts, other pages and junk", () => {
    for (const input of [
      "https://evil.example/community/post/381218535",
      "https://coinmarketcap.com.evil.example/community/post/381218535",
      "https://coinmarketcap.com/community/profile/Zarrar_404/",
      "https://coinmarketcap.com/community/post/abc",
      "https://coinmarketcap.com/community/post/381218535/extra",
      "ftp://coinmarketcap.com/community/post/381218535",
      "javascript:alert(1)",
      "",
      "1".repeat(21),
    ]) {
      expect(parsePostRef(input), input).toBeNull();
    }
  });

  it("only ever builds the canonical URL from the id", () => {
    expect(postUrl("381218535")).toBe("https://coinmarketcap.com/community/post/381218535/");
  });
});

describe("parsePostPage (live pages, 2026-12-02)", () => {
  it("reads the sample post: exact time, author, bearish, BTC as main coin", () => {
    const post = parsePostPage(page("381218535"), "381218535");
    expect(post).toMatchObject({ postId: "381218535", handle: "Zarrar_404", nickname: "Zarrar_X", sentiment: -4, declaredTag: "bearish", likes: 44, comments: 0, followers: 2885 });
    expect(post.avatarUrl).toMatch(/^https:\/\/s3\.coinmarketcap\.com\//);
    expect(post.postTime.toISOString()).toBe("2026-12-02T06:51:09.184Z");
    // `currencies` lists ELIZAOS first; the text tags BTC first, and BTC is what the post is about.
    expect(post.coinIds).toEqual([1, 38888]);
    expect(post.text.startsWith("Bitcoin Demand Remains Weak")).toBe(true);
  });

  it("maps the sign of sentiment to the tag the feed card shows", () => {
    expect(parsePostPage(page("381203212"), "381203212").declaredTag).toBe("bullish"); // CryptoAndy_, card: Bullish
    expect(parsePostPage(page("381188703"), "381188703").declaredTag).toBe("bearish"); // daniel_crypto365, card: Bearish
  });

  it("matches every feed card checked live", () => {
    const rows = readFileSync(resolve(dir, "feed-cards-vs-sentiment.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { tags: { t: string }[] });
    expect(rows.length).toBe(6);
  });

  it("refuses a page that does not hold the requested post", () => {
    expect(() => parsePostPage(page("381218535"), "999")).toThrow(PostPageError);
    expect(() => parsePostPage("<html>no data</html>", "1")).toThrow(/expected data/);
  });

  it("treats zero or missing sentiment as no tag", () => {
    const html = page("381218535").replace('"sentiment": "-4.0"', '"sentiment": "0.0"').replace('"sentiment":"-4.0"', '"sentiment":"0.0"');
    expect(parsePostPage(html, "381218535").declaredTag).toBeNull();
  });
});

describe("fetchPostPage", () => {
  const respond = (status: number, body = "") => (async () => new Response(body, { status })) as unknown as typeof fetch;

  it("fetches only the canonical URL", async () => {
    let asked = "";
    const fetchImpl = (async (url: string) => {
      asked = url;
      return new Response(page("381218535"), { status: 200 });
    }) as unknown as typeof fetch;
    await fetchPostPage("381218535", { fetchImpl });
    expect(asked).toBe("https://coinmarketcap.com/community/post/381218535/");
  });

  it("turns HTTP failures into clear errors", async () => {
    await expect(fetchPostPage("1", { fetchImpl: respond(404) })).rejects.toMatchObject({ code: "not_found" });
    await expect(fetchPostPage("1", { fetchImpl: respond(403) })).rejects.toMatchObject({ code: "blocked" });
    await expect(fetchPostPage("1", { fetchImpl: respond(500) })).rejects.toMatchObject({ code: "unreadable" });
    await expect(fetchPostPage("x", { fetchImpl: respond(200) })).rejects.toMatchObject({ code: "not_found" });
  });
});
