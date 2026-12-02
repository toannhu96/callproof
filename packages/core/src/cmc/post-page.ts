import { z } from "zod";

/**
 * Reading one public CoinMarketCap Community post from its page.
 *
 * Verified against live pages on 2026-12-02 (fixtures/2026-12-02-post-pages/).
 * The page embeds the post as JSON in `<script id="__NEXT_DATA__">`, under
 * props.pageProps.dehydratedState.queries[*].state.data[*], matched by `gravityId`.
 *
 * Direction: the Bullish/Bearish tag shown on feed cards matched the sign of the
 * post's `sentiment` in every post checked (negative = Bearish, positive = Bullish,
 * 0 = no tag). The `bullish` field did not match and is ignored.
 */

export const CMC_WEB_BASE = "https://coinmarketcap.com";

/** Hosts a pasted link may use. Anything else is refused, and we never fetch a user's URL as given. */
const HOSTS = new Set(["coinmarketcap.com", "www.coinmarketcap.com", "m.coinmarketcap.com"]);
const POST_PATH = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?community\/post\/(\d{1,20})\/?$/i;

/**
 * Turn what someone pasted into a post id: a full post URL (with or without
 * https, www, a language prefix, a trailing slash or a query), or a bare id.
 * Returns null for anything else, including other hosts.
 */
export function parsePostRef(input: string): string | null {
  const raw = input.trim();
  if (/^\d{1,20}$/.test(raw)) return raw;
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!HOSTS.has(url.hostname.toLowerCase())) return null;
  return POST_PATH.exec(url.pathname)?.[1] ?? null;
}

export function postUrl(postId: string, base = CMC_WEB_BASE): string {
  return `${base}/community/post/${postId}/`;
}

export class PostPageError extends Error {
  constructor(
    readonly code: "not_found" | "blocked" | "unreadable" | "network",
    message: string,
  ) {
    super(message);
    this.name = "PostPageError";
  }
}

const MAX_BYTES = 2 * 1024 * 1024;

/** Fetch one post page. Only ever requests the canonical URL built from the id. */
export async function fetchPostPage(postId: string, opts: { fetchImpl?: typeof fetch; base?: string; timeoutMs?: number } = {}): Promise<string> {
  if (!/^\d{1,20}$/.test(postId)) throw new PostPageError("not_found", "Not a post id.");
  const fetchImpl = opts.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await fetchImpl(postUrl(postId, opts.base), {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; TrackRecord/1.0; +https://track-record-lyart.vercel.app/methodology)", Accept: "text/html" },
      redirect: "follow",
      signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
    });
  } catch (e) {
    throw new PostPageError("network", `Could not reach CoinMarketCap: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (res.status === 404) throw new PostPageError("not_found", "CoinMarketCap has no post with that id.");
  if (res.status === 403 || res.status === 429 || res.status === 503) throw new PostPageError("blocked", `CoinMarketCap refused the request (HTTP ${res.status}). Try again in a minute.`);
  if (!res.ok) throw new PostPageError("unreadable", `CoinMarketCap answered HTTP ${res.status}.`);
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > MAX_BYTES) throw new PostPageError("unreadable", "The post page is unexpectedly large.");
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new PostPageError("unreadable", "The post page is unexpectedly large.");
  return text;
}

const num = z.union([z.number(), z.string()]).transform((v, ctx) => {
  const n = Number(v);
  if (!Number.isFinite(n)) {
    ctx.addIssue({ code: "custom", message: "not a number" });
    return z.NEVER;
  }
  return n;
});

const rawPostSchema = z.object({
  gravityId: z.string().regex(/^\d{1,20}$/),
  owner: z.object({
    handle: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/),
    nickname: z.string().max(100).optional(),
    followers: num.optional(),
    avatar: z.object({ url: z.string().max(500) }).partial().optional(),
  }),
  textContent: z.string().default(""),
  originalContent: z.string().optional(),
  postTime: num,
  sentiment: num.optional(),
  likeCount: num.optional(),
  commentCount: num.optional(),
  currencies: z.array(z.object({ id: z.number().int().positive(), symbol: z.string() })).default([]),
});

export interface PagePost {
  postId: string;
  handle: string;
  nickname: string | null;
  /** The author's follower count on CoinMarketCap when the post was read. */
  followers: number | null;
  /** Avatar image, only when it is served from CoinMarketCap's own image host. */
  avatarUrl: string | null;
  postTime: Date;
  text: string;
  /** CoinMarketCap coin ids, main coin first (the first coin tagged in the text). */
  coinIds: number[];
  sentiment: number | null;
  /** The Bullish/Bearish tag CoinMarketCap shows on the post, from the sign of `sentiment`. */
  declaredTag: "bullish" | "bearish" | null;
  likes: number;
  comments: number;
}

function findPost(node: unknown, postId: string, depth = 0): unknown {
  if (depth > 12 || node === null || typeof node !== "object") return undefined;
  if (!Array.isArray(node) && (node as { gravityId?: unknown }).gravityId === postId && "postTime" in node) return node;
  for (const value of Array.isArray(node) ? node : Object.values(node)) {
    const hit = findPost(value, postId, depth + 1);
    if (hit) return hit;
  }
  return undefined;
}

/** Coin ids in the order the text tags them, from the post's rich content. */
function tokenOrder(originalContent: string | undefined): number[] {
  if (!originalContent) return [];
  try {
    const ids: number[] = [];
    const visit = (n: unknown): void => {
      if (Array.isArray(n)) return n.forEach(visit);
      if (n && typeof n === "object") {
        const o = n as { type?: unknown; content?: { id?: unknown } };
        if (o.type === "token" && typeof o.content?.id === "number" && !ids.includes(o.content.id)) ids.push(o.content.id);
      }
    };
    visit(JSON.parse(originalContent));
    return ids;
  } catch {
    return [];
  }
}

export function parsePostPage(html: string, postId: string): PagePost {
  const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new PostPageError("unreadable", "The post page did not contain the expected data.");
  let data: unknown;
  try {
    data = JSON.parse(m[1]!);
  } catch {
    throw new PostPageError("unreadable", "The post page data was not valid JSON.");
  }
  const raw = findPost(data, postId);
  if (!raw) throw new PostPageError("not_found", "CoinMarketCap has no post with that id, or it was removed.");
  const parsed = rawPostSchema.safeParse(raw);
  if (!parsed.success) throw new PostPageError("unreadable", "The post data had an unexpected shape.");
  const p = parsed.data;

  const listed = p.currencies.map((c) => c.id);
  const ordered = tokenOrder(p.originalContent).filter((id) => listed.includes(id));
  const coinIds = [...new Set([...ordered, ...listed])].slice(0, 10);
  const sentiment = p.sentiment ?? null;

  return {
    postId: p.gravityId,
    handle: p.owner.handle,
    nickname: p.owner.nickname?.trim() || null,
    followers: p.owner.followers ?? null,
    avatarUrl: /^https:\/\/s[23]\.coinmarketcap\.com\//.test(p.owner.avatar?.url ?? "") ? p.owner.avatar!.url! : null,
    postTime: new Date(p.postTime),
    text: p.textContent.slice(0, 4000),
    coinIds,
    sentiment,
    declaredTag: sentiment === null || sentiment === 0 ? null : sentiment > 0 ? "bullish" : "bearish",
    likes: p.likeCount ?? 0,
    comments: p.commentCount ?? 0,
  };
}
