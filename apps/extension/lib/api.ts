import type { AuthorBadge, PostVerdict } from "./badge";

export interface BadgeResponse {
  authors: AuthorBadge[];
  posts: PostVerdict[];
}

/** Narrow, defensive validation: anything unexpected from the network is dropped, not rendered. */
export function parseBadgeResponse(raw: unknown): BadgeResponse {
  const out: BadgeResponse = { authors: [], posts: [] };
  if (typeof raw !== "object" || raw === null) return out;
  const { authors, posts } = raw as { authors?: unknown; posts?: unknown };
  if (Array.isArray(authors)) {
    for (const a of authors) {
      if (typeof a?.id === "number" && typeof a.nickname === "string" && typeof a.decided === "number" && typeof a.hits === "number") {
        out.authors.push({ id: a.id, nickname: a.nickname, decided: a.decided, hits: a.hits, hitRate: typeof a.hitRate === "number" ? a.hitRate : null, ranked: a.ranked === true });
      }
    }
  }
  if (Array.isArray(posts)) {
    for (const p of posts) {
      if (typeof p?.postId === "string" && typeof p.callId === "number" && ["FOLLOW", "SKIP", "FADE", "NO_RECORD"].includes(p.label)) {
        out.posts.push({ postId: p.postId, callId: p.callId, label: p.label });
      }
    }
  }
  return out;
}

/**
 * One request for a whole batch of posts. Only author names and post ids that
 * are already visible on the public page are sent; nothing about the viewer is.
 */
export async function fetchBadges(apiBase: string, names: string[], postIds: string[], fetchImpl: typeof fetch = fetch): Promise<BadgeResponse> {
  const params = new URLSearchParams();
  if (names.length) params.set("authors", [...new Set(names)].slice(0, 100).join(","));
  if (postIds.length) params.set("posts", [...new Set(postIds)].slice(0, 200).join(","));
  const res = await fetchImpl(`${apiBase}/api/v1/badges?${params}`, { credentials: "omit", signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`badges request failed: ${res.status}`);
  return parseBadgeResponse(await res.json());
}

export interface ObservationPayload {
  postId: string;
  handle: string;
  displayName: string | null;
  coinIds: number[];
  declaredTag: "bullish" | "bearish" | null;
  ageText: string;
  excerpt: string;
  influenceScore: number | null;
}

/**
 * Report posts visible on the public Community page. Only what CMC already
 * shows publicly is sent: post id, author handle, tagged coins, tag, age and text.
 */
export async function sendObservations(apiBase: string, observations: ObservationPayload[], fetchImpl: typeof fetch = fetch): Promise<void> {
  if (observations.length === 0) return;
  const res = await fetchImpl(`${apiBase}/api/v1/observations`, {
    method: "POST",
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ observations: observations.slice(0, 50) }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`observations request failed: ${res.status}`);
}
