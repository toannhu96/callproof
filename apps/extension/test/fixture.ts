/**
 * A reduced copy of one post card from coinmarketcap.com/community/, taken from
 * the live page on 2026-11-24: same nesting, same `data-test` hooks, same
 * placement of the Influence Score and of the Bullish/Bearish tag (a span that
 * holds the label text and an icon). Class names are omitted because the real
 * ones are generated and the selectors must not depend on them.
 */
export const post = (o: { handle: string; name: string; score: string; text: string; tag?: "Bullish" | "Bearish"; postId?: string; age?: string; hooks?: boolean }) => {
  const t = (name: string) => (o.hooks === false ? "" : ` data-test="${name}"`);
  return `
<div role="gridcell"><section>
  <section${t("post-item")}${o.hooks === false || !o.postId ? "" : ` data-post-id="${o.postId}"`}>
    <div${t("post-user-avatar")}><a href="/community/profile/${o.handle}/?source_entry=Community"><div><img /></div></a></div>
    <div>
      <div><div><div>
        <a href="/community/profile/${o.handle}/"><span${t("post-username")}>${o.name}</span></a>
        <a href="/community/profile/${o.handle}/"><span${t("post-handle")}>@ ${o.handle}</span></a>
        <div><span>· ${o.age ?? "2h"}</span></div>
      </div></div></div>
      <div><span>${o.score} Influence Score</span></div>
    </div>
    <aside><button><div data-role="btn-content"><div data-role="btn-content-item">Follow</div></div></button></aside>
    <section>
      <div><div><div dir="ltr">
        <p><span data-slate-node="element">${o.text}</span>
           <span data-slate-node="element"${t("post-coin")} data-coin-id="1" data-coin-symbol="BTC"><a href="/community/?cryptoId=1"></a></span></p>
      </div></div></div>
      <div>
        <div><img /><span>BTC</span><span><svg></svg><span>3.08%</span></span></div>
        ${o.tag ? `<span>${o.tag}<svg viewBox="0 0 24 24"></svg></span>` : ""}
      </div>
      <section${o.hooks === false ? "" : ` data-id="EmojiSelectContainer-${o.postId ?? "0"}"`}><div><span>4</span></div></section>
      <aside${o.hooks === false ? "" : ` data-id="PostToolbar-${o.postId ?? "0"}"`}><span>13.2K</span></aside>
    </section>
  </section>
</section></div>`;
};

export const FEED = `<main data-test="home-post-list"><div role="grid" class="feed">
${post({ handle: "CryptoFeedNews", name: "Crypto Feed News", score: "107.02", text: "BTC faced renewed selling pressure. A bearish week ahead?", tag: "Bearish", postId: "371234567", age: "Nov 17" })}
${post({ handle: "0xZeno", name: "CryptoZeno", score: "125.34", text: "I won't bet against the odds. Still bullish.", tag: "Bullish", postId: "371234999" })}
${post({ handle: "quiet_one", name: "Quiet One", score: "1,204.5", text: "Just a question about fees." })}
</div></main>`;
