/**
 * Stand-in for pro-api.coinmarketcap.com, coinmarketcap.com post pages and
 * api.openai.com, for end-to-end tests.
 *
 * Responses follow the live responses saved in /fixtures: API shapes from
 * 2026-12-01 and Community post pages from 2026-12-02 (the `__NEXT_DATA__` JSON).
 * The test controls prices, post pages and key state through POST /__control.
 */
import { createServer } from "node:http";

const port = Number(process.env.FAKE_API_PORT ?? 4319);
const META = { 1: { symbol: "BTC", name: "Bitcoin", slug: "bitcoin" }, 1027: { symbol: "ETH", name: "Ethereum", slug: "ethereum" } };

/**
 * Prices: `prices` are the current quotes; `history` defines past prices as
 * base * e^(perHour * hours since t0) per coin, served by quotes/historical.
 */
let state = {
  keyExpired: false,
  prices: { 1: 60000, 1027: 2000 },
  history: { t0: Date.parse("2026-11-20T12:00:00.000Z"), coins: { 1: { base: 60000, perHour: 0 }, 1027: { base: 2000, perHour: 0 } } },
  posts: {},
  /** Community post pages by id: { handle, nickname, postTime (ms), sentiment, coins: [{ id, symbol }], text }. */
  pages: {},
  calls: [],
};
const historicalPrice = (id, t) => {
  const m = state.history.coins[id];
  return m ? m.base * Math.exp((m.perHour * (t - state.history.t0)) / 3_600_000) : null;
};

const ok = (data, credits = 1) => ({ data, status: { timestamp: new Date().toISOString(), error_code: 0, error_message: null, elapsed: 1, credit_count: credits } });
// Mirrors the live refusal saved on 2026-11-26, including error_code as a number.
const expired = { status: { timestamp: new Date().toISOString(), error_code: 1004, error_message: "Your API Key's subscription plan has expired.", elapsed: 0, credit_count: 0, notice: null } };

/** Decisions API: the post text carries markers so the test decides what the "model" says. */
function decide(body) {
  const data = body.input?.[0]?.content?.find((c) => c.type === "input_json")?.data ?? {};
  const text = String(data.post_text ?? "");
  const dir = text.includes("[bull]") ? "bullish" : text.includes("[bear]") ? "bearish" : "neutral";
  const news = text.includes("[news]");
  const p = (v) => (v === dir ? 0.9 : 0.05);
  return {
    model: "gpt-6-luna",
    answers: [
      { type: "predicate", name: "is_call", probability: dir === "neutral" || news ? 0.15 : 0.92 },
      { type: "choice", name: "direction", choice: dir, confidence: 0.9, probabilities: ["bullish", "bearish", "neutral"].map((v) => ({ value: v, probability: p(v) })) },
      { type: "score", name: "specificity", score: 2, confidence: 0.8, probabilities: [] },
      { type: "predicate", name: "is_news_repost", probability: news ? 0.9 : 0.05 },
    ],
    usage: { input_tokens: 120, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 }, output_tokens: 0, total_tokens: 120 },
  };
}

/** A post page shaped like the live one: the post sits in __NEXT_DATA__, coins in reading order in originalContent. */
function postPage(id, p) {
  const post = {
    gravityId: id,
    owner: { nickname: `${p.handle} display`, handle: p.handle, followers: "2500", avatar: { url: "https://example.invalid/not-cmc.jpg", status: 2 } },
    textContent: p.text,
    originalContent: JSON.stringify([[{ type: "text", content: p.text }], p.coins.map((c) => ({ type: "token", content: { id: c.id, symbol: c.symbol } }))]),
    postTime: String(p.postTime),
    sentiment: String(p.sentiment ?? 0),
    likeCount: "12",
    commentCount: "3",
    // The API lists coins in another order than the text; the main coin comes from the text.
    currencies: [...p.coins].reverse().map((c) => ({ id: c.id, symbol: c.symbol, slug: c.symbol.toLowerCase(), assetType: "crypto" })),
    bullish: true, // present on live pages but unrelated to the tag; must be ignored
  };
  const data = { props: { pageProps: { dehydratedState: { queries: [{ state: { data: [post] } }] } } }, page: "/community/post/[id]" };
  return `<!DOCTYPE html><html><body><div id="__next"></div><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script></body></html>`;
}

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  let raw = "";
  for await (const chunk of req) raw += chunk;
  state.calls.push(`${req.method} ${url.pathname}`);

  if (url.pathname === "/__control") {
    if (req.method === "POST") state = { ...state, ...JSON.parse(raw || "{}") };
    return send(res, 200, { ...state, calls: state.calls.length });
  }
  const pageMatch = /^\/community\/post\/(\d+)\/$/.exec(url.pathname);
  if (pageMatch) {
    const p = state.pages[pageMatch[1]];
    res.writeHead(p ? 200 : 404, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(p ? postPage(pageMatch[1], p) : "<html><body>Not found</body></html>");
  }
  if (url.pathname === "/v1/decisions") {
    if (!String(req.headers.authorization ?? "").startsWith("Bearer ")) return send(res, 401, { error: "no key" });
    return send(res, 200, decide(JSON.parse(raw)));
  }
  if (!req.headers["x-cmc_pro_api_key"]) return send(res, 401, { status: { error_code: 1002, error_message: "API key missing." } });
  if (state.keyExpired) return send(res, 402, expired);

  switch (url.pathname) {
    case "/v3/cryptocurrency/listings/latest":
      return send(res, 200, ok(Object.entries(META).map(([id, m]) => ({ id: Number(id), ...m }))));
    case "/v1/cryptocurrency/trending/latest":
      return send(res, 200, ok([{ id: 1027, symbol: "ETH" }]));
    case "/v3/cryptocurrency/quotes/historical": {
      const start = Date.parse(url.searchParams.get("time_start"));
      const end = Date.parse(url.searchParams.get("time_end"));
      const data = {};
      for (const id of url.searchParams.get("id").split(",").map(Number)) {
        if (!META[id]) continue;
        const quotes = [];
        for (let t = Math.ceil(start / 300_000) * 300_000; t <= end; t += 300_000) quotes.push({ timestamp: new Date(t).toISOString(), quote: { USD: { price: historicalPrice(id, t) } } });
        data[id] = { id, ...META[id], quotes };
      }
      return send(res, 200, ok(data));
    }
    case "/v1/content/posts/latest":
      // Not in the Startup plan (live, 2026-12-01).
      return send(res, 403, { status: { error_code: 1006, error_message: "Your API Key subscription plan doesn't support this endpoint.", credit_count: 0 } });
    case "/v1/community/trending/token": {
      const limit = Number(url.searchParams.get("limit"));
      // The live API rejects limits outside 1..5 (saved response, 2026-11-26).
      if (!(limit >= 1 && limit <= 5)) return send(res, 400, { status: { error_code: 400, error_message: "limit must be an integer between 1 and 5", credit_count: 0 } });
      return send(res, 200, ok([{ cryptocurrency_id: 1027 }], 0));
    }
    case "/v3/cryptocurrency/quotes/latest": {
      const ids = url.searchParams.get("id").split(",").map(Number);
      // v3 shape, as returned live on 2026-12-01: data is a list, quote is a list of currencies.
      return send(res, 200, ok(ids.filter((id) => META[id]).map((id) => ({ id, ...META[id], quote: [{ id: 2781, symbol: "USD", price: state.prices[id], last_updated: new Date().toISOString() }] }))));
    }
    default:
      return send(res, 404, { status: { error_code: 404, error_message: "not found" } });
  }
}).listen(port, () => console.log(`fake APIs on ${port}`));
