import { BADGE_ATTR, type PostCard } from "./selectors";

export interface AuthorBadge {
  id: number;
  nickname: string;
  decided: number;
  hits: number;
  hitRate: number | null;
  ranked: boolean;
}

export interface PostVerdict {
  postId: string;
  callId: number;
  label: "FOLLOW" | "SKIP" | "FADE" | "NO_RECORD";
}

const VERDICT_TEXT: Record<PostVerdict["label"], { text: string; tone: "good" | "bad" | "neutral"; mark: string }> = {
  FOLLOW: { text: "Follow", tone: "good", mark: "✓" },
  FADE: { text: "Fade", tone: "bad", mark: "⇄" },
  SKIP: { text: "Skip", tone: "neutral", mark: "–" },
  NO_RECORD: { text: "No record", tone: "neutral", mark: "?" },
};

/* Styles live inside the shadow root, so the host page cannot break them and they cannot leak out. */
const CSS = `
:host { all: initial; display: inline-flex; vertical-align: middle; margin-left: 8px; max-width: 100%; }
:host([data-placement="block"]) { display: flex; margin: 8px 0; }
a, span.pill {
  display: inline-flex; align-items: center; gap: 6px;
  font: 600 12px/1 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  font-variant-numeric: tabular-nums;
  padding: 4px 8px; border-radius: 999px; text-decoration: none; white-space: nowrap;
  color: #0b0b0b; background: #f0efec; border: 1px solid #dedcd6;
}
a:hover { border-color: #2a78d6; }
a:focus-visible { outline: 2px solid #2a78d6; outline-offset: 2px; }
.muted { color: #6f6e69; font-weight: 500; }
.sep { width: 1px; height: 10px; background: #c9c7c0; }
.good { color: #0b7a0b; } .bad { color: #c22f2f; }
@media (prefers-color-scheme: dark) {
  a, span.pill { color: #f0efec; background: #242423; border-color: #383835; }
  .muted { color: #9a998f; } .sep { background: #4a4a46; }
  .good { color: #3fc23f; } .bad { color: #f07f7f; }
}
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text; // textContent only: API strings are never parsed as HTML
  return node;
}

/**
 * Insert a badge at the foot of the post card. `author` is null when the author has
 * no record with us, which renders a quiet "no record yet" pill, never an error.
 */
export function renderBadge(card: PostCard, author: AuthorBadge | null, verdict: PostVerdict | null, siteBase: string): HTMLElement {
  const host = el("span");
  host.setAttribute(BADGE_ATTR, "badge");
  host.dataset.placement = card.placement;
  const shadow = host.attachShadow({ mode: "open" });
  shadow.appendChild(el("style", undefined, CSS));

  if (!author || author.decided === 0) {
    const pill = el("span", "pill muted", "No track record yet");
    pill.title = "Track Record has not graded any calls from this author yet.";
    shadow.appendChild(pill);
  } else {
    const link = el("a");
    link.href = `${siteBase}/author/${author.id}`;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    const rate = Math.round((author.hitRate ?? 0) * 100);
    const label = `Track Record: ${rate}% of ${author.decided} graded calls were right${author.ranked ? "" : " (too few to rank)"}`;
    link.setAttribute("aria-label", verdict ? `${label}. Verdict on this post: ${VERDICT_TEXT[verdict.label].text}. Opens in a new tab.` : `${label}. Opens in a new tab.`);

    link.title = label;
    link.appendChild(el("span", author.ranked ? undefined : "muted", `${rate}% right`));
    link.appendChild(el("span", "muted", `${author.hits}/${author.decided} calls`));
    if (verdict) {
      const v = VERDICT_TEXT[verdict.label];
      link.appendChild(el("span", "sep"));
      link.appendChild(el("span", v.tone === "neutral" ? "muted" : v.tone, `${v.mark} ${v.text}`));
    }
    shadow.appendChild(link);
  }

  card.card.setAttribute(BADGE_ATTR, "done");
  card.anchor.insertAdjacentElement(card.position, host);
  return host;
}
