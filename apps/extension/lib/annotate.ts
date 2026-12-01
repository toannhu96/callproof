import { fetchBadges, sendObservations, type ObservationPayload } from "./api";
import { renderBadge } from "./badge";
import { BADGE_ATTR, findPostCards } from "./selectors";

/**
 * Badge every post card currently on the page that does not have one.
 * Safe to call repeatedly: finished cards are marked and skipped.
 */
export async function annotate(apiBase: string, root: ParentNode = document, fetchImpl: typeof fetch = fetch, options: { share?: boolean } = {}): Promise<number> {
  const cards = findPostCards(root);
  if (cards.length === 0) return 0;
  // Mark immediately so a second pass during the request does not pick the same cards up.
  for (const c of cards) c.card.setAttribute(BADGE_ATTR, "pending");

  // Report the posts first so a newly seen post already has its call when badges are fetched.
  if (options.share !== false) {
    const observations: ObservationPayload[] = cards.flatMap((c) =>
      c.postId && c.ageText && c.coinIds.length > 0
        ? [{ postId: c.postId, handle: c.handle, displayName: c.displayName, coinIds: c.coinIds.slice(0, 10), declaredTag: c.declaredTag, ageText: c.ageText, excerpt: c.excerpt, influenceScore: c.influenceScore }]
        : [],
    );
    // Reporting is best-effort: a failure must not stop the badges.
    await sendObservations(apiBase, observations, fetchImpl).catch(() => undefined);
  }

  // The API identifies authors by nickname; the page shows a handle and a display name. Ask about both.
  const names = cards.flatMap((c) => [c.handle, ...(c.displayName ? [c.displayName] : [])]);
  const postIds = cards.flatMap((c) => (c.postId ? [c.postId] : []));

  try {
    const data = await fetchBadges(apiBase, names, postIds, fetchImpl);
    const byName = new Map(data.authors.map((a) => [a.nickname.toLowerCase(), a]));
    const byPost = new Map(data.posts.map((p) => [p.postId, p]));
    for (const c of cards) {
      const author = byName.get(c.handle.toLowerCase()) ?? (c.displayName ? byName.get(c.displayName.toLowerCase()) : undefined) ?? null;
      renderBadge(c, author, c.postId ? (byPost.get(c.postId) ?? null) : null, apiBase);
    }
    return cards.length;
  } catch {
    // Network or server trouble: leave the page exactly as CoinMarketCap rendered it and allow a retry.
    for (const c of cards) c.card.removeAttribute(BADGE_ATTR);
    return 0;
  }
}
