/**
 * Everything that depends on CoinMarketCap's Community page markup lives here.
 *
 * Verified against the live page on 2026-11-24. Class names there are generated
 * and change between releases, so nothing below uses them. The page does carry
 * stable test hooks, which are used first:
 *
 *   section[data-test="post-item"][data-post-id]   one post
 *   [data-test="post-username"]                     display name
 *   [data-test="post-handle"]                       "@ handle"
 *   [data-test="post-coin"][data-coin-id]           tagged coin
 *
 * If those hooks disappear, a structural fallback finds posts through their
 * /community/profile/<handle>/ links instead.
 */

export interface PostCard {
  /** Element the badge is inserted after. */
  anchor: HTMLElement;
  /**
   * inline: beside the Bullish/Bearish tag, in the row at the foot of the card.
   * block: on its own line just above the reactions row, for posts with no tag.
   * The author's name row is never used: it is narrow and the Follow button overlaps it.
   */
  placement: "inline" | "block";
  /** Where the badge goes relative to `anchor`. */
  position: "afterend" | "beforebegin" | "beforeend";
  card: HTMLElement;
  /** From the profile URL, e.g. "CryptoFeedNews". */
  handle: string;
  /** Display name shown next to the avatar, when it could be read. */
  displayName: string | null;
  postId: string | null;
  declaredTag: "bullish" | "bearish" | null;
  /** CoinMarketCap's own Influence Score, read from the page (it is not in the API). */
  influenceScore: number | null;
  /** CoinMarketCap ids of the coins tagged in the post. */
  coinIds: number[];
  /** The relative age the card shows, without the "·", e.g. "2h" or "Nov 17". */
  ageText: string | null;
  /** Visible post text, trimmed, for classifying posts that carry no tag. */
  excerpt: string;
}

const PROFILE_RE = /\/community\/profile\/([^/?#]+)/;
export const BADGE_ATTR = "data-track-record";

export function handleFromHref(href: string): string | null {
  const m = PROFILE_RE.exec(href);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]!);
  } catch {
    return m[1]!;
  }
}

/** Text that belongs to the element itself, ignoring text inside child elements. */
function ownText(el: Element): string {
  let text = "";
  for (const node of el.childNodes) if (node.nodeType === 3) text += node.textContent ?? "";
  return text.trim();
}

function profileLinks(root: ParentNode): HTMLAnchorElement[] {
  return [...root.querySelectorAll<HTMLAnchorElement>('a[href*="/community/profile/"]')];
}

/**
 * The author's own Bullish/Bearish tag. It is a short element whose own text is
 * exactly the label (it also holds an icon). The post body is skipped so a post
 * that merely says "bearish" is not mistaken for a tag.
 */
function findTag(card: HTMLElement): { el: HTMLElement; tag: "bullish" | "bearish" } | null {
  let found: { el: HTMLElement; tag: "bullish" | "bearish" } | null = null;
  for (const el of card.querySelectorAll<HTMLElement>("span, div")) {
    if (el.closest('p, [dir="ltr"], [data-slate-node]')) continue;
    const text = ownText(el).toLowerCase();
    if (text === "bullish" || text === "bearish") found = { el, tag: text };
  }
  return found;
}

/** Read from the one element that holds it, so a neighbouring "2h" or date cannot run into the number. */
function findInfluence(card: HTMLElement): { el: HTMLElement; score: number } | null {
  for (const el of card.querySelectorAll<HTMLElement>("span, div")) {
    const m = /^([\d,]+(?:\.\d+)?)\s*Influence Score$/i.exec(ownText(el));
    if (m) {
      const n = Number(m[1]!.replace(/,/g, ""));
      return Number.isFinite(n) ? { el, score: n } : null;
    }
  }
  return null;
}

/** The header shows the age as its own element, "· 2h" or "· Nov 17". */
function readAge(card: HTMLElement): string | null {
  for (const el of card.querySelectorAll<HTMLElement>("span")) {
    const m = /^·\s*(.{1,20})$/.exec(ownText(el));
    if (m) return m[1]!.trim();
  }
  return null;
}

function readExcerpt(card: HTMLElement): string {
  const body = card.querySelector<HTMLElement>('[dir="ltr"]');
  const text = (body ?? card).querySelectorAll("p").length
    ? [...(body ?? card).querySelectorAll("p")].map((p) => p.textContent ?? "").join(" ")
    : (body?.textContent ?? "");
  return text.replace(/\s+/g, " ").trim().slice(0, 600);
}

function readCoinIds(card: HTMLElement): number[] {
  const ids: number[] = [];
  for (const el of card.querySelectorAll<HTMLElement>('[data-test="post-coin"][data-coin-id]')) {
    const id = Number(el.dataset.coinId);
    if (Number.isInteger(id) && id > 0 && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

function build(card: HTMLElement, handle: string, postId: string | null): PostCard {
  const links = profileLinks(card);
  const nameEl = card.querySelector<HTMLElement>('[data-test="post-username"]');
  const nameLink = nameEl?.closest("a") ?? links.find((a) => {
    const text = (a.textContent ?? "").trim();
    return text.length > 0 && !text.startsWith("@");
  });
  const tag = findTag(card);
  const influence = findInfluence(card);
  // Prefer the tag row. Without a tag, sit above the reactions row, else at the foot of the card.
  const footer = card.querySelector<HTMLElement>('[data-id^="EmojiSelectContainer-"]');
  const [anchor, position]: [HTMLElement, PostCard["position"]] = tag ? [tag.el, "afterend"] : footer ? [footer, "beforebegin"] : [card, "beforeend"];
  return {
    anchor,
    position,
    placement: tag ? "inline" : "block",
    card,
    handle,
    displayName: (nameEl ?? nameLink)?.textContent?.trim() || null,
    postId,
    declaredTag: tag?.tag ?? null,
    influenceScore: influence?.score ?? null,
    coinIds: readCoinIds(card),
    ageText: readAge(card),
    excerpt: readExcerpt(card),
  };
}

function fromTestHooks(root: ParentNode): PostCard[] | null {
  const items = [...root.querySelectorAll<HTMLElement>('[data-test="post-item"]')];
  if (items.length === 0) return null;
  const cards: PostCard[] = [];
  for (const item of items) {
    if (item.hasAttribute(BADGE_ATTR)) continue;
    const link = profileLinks(item)[0];
    const handle = link ? handleFromHref(link.getAttribute("href") ?? "") : null;
    if (!handle) continue;
    cards.push(build(item, handle, item.dataset.postId || null));
  }
  return cards;
}

/** Fallback: the largest block around a profile link that still belongs to one author. */
function fromProfileLinks(root: ParentNode): PostCard[] {
  const limit = root instanceof Element ? root : document.documentElement;
  const handlesIn = (el: Element) => new Set(profileLinks(el).flatMap((a) => handleFromHref(a.getAttribute("href") ?? "") ?? []));
  const seen = new Set<HTMLElement>();
  const cards: PostCard[] = [];
  for (const link of profileLinks(root)) {
    const handle = handleFromHref(link.getAttribute("href") ?? "");
    if (!handle) continue;
    let card: HTMLElement = link;
    for (let node = link.parentElement; node && node !== limit && node !== document.body; node = node.parentElement) {
      const handles = handlesIn(node);
      if (handles.size !== 1 || !handles.has(handle)) break;
      card = node;
    }
    if (seen.has(card) || card.hasAttribute(BADGE_ATTR)) continue;
    seen.add(card);
    cards.push(build(card, handle, null));
  }
  return cards;
}

/** Find post cards under `root` that do not carry a badge yet. */
export function findPostCards(root: ParentNode = document): PostCard[] {
  return fromTestHooks(root) ?? fromProfileLinks(root);
}
