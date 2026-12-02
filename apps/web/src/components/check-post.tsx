"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";

type Result =
  | { ok: true; status: "created" | "existing" | "not_a_call" | "pending_classification" | "unknown_coin" | "no_coin"; callId: number | null }
  | { ok: false; message: string };

const EXPLAIN: Record<string, string> = {
  not_a_call: "This post was read and is not a price call, so there is nothing to grade.",
  pending_classification: "This post has no Bullish or Bearish tag. It is saved and will be graded once it has been read for a direction.",
  unknown_coin: "CoinMarketCap has no price history for the coin this post tags, so it cannot be graded.",
  no_coin: "This post does not tag a coin, so there is nothing to grade.",
};

/** Paste a CoinMarketCap Community post link; the server reads, prices and grades it. */
export function CheckPost() {
  const router = useRouter();
  const inputId = useId();
  const hintId = useId();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "info"; text: string } | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!url.trim() || busy) return;
    setBusy(true);
    setMessage({ tone: "info", text: "Reading the post and fetching CoinMarketCap prices…" });
    try {
      const res = await fetch("/api/v1/posts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: url.trim() }) });
      const data = (await res.json()) as Result;
      if (!data.ok) {
        setMessage({ tone: "error", text: data.message });
      } else if (data.callId !== null) {
        setMessage({ tone: "info", text: "Done. Opening the call…" });
        router.push(`/call/${data.callId}`);
        return;
      } else {
        setMessage({ tone: "info", text: EXPLAIN[data.status] ?? "Saved." });
      }
    } catch {
      setMessage({ tone: "error", text: "Could not reach Track Record. Check your connection and try again." });
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="rounded-xl border border-border bg-surface p-4 sm:p-5" aria-busy={busy}>
      <label htmlFor={inputId} className="block font-semibold">
        Check a call
      </label>
      <p id={hintId} className="mt-1 text-sm text-ink-2">
        Paste a CoinMarketCap Community post link. We read the post, price it with CoinMarketCap history and grade it at 1 hour, 24 hours and 7 days.
      </p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <input
          id={inputId}
          type="text"
          inputMode="url"
          required
          autoComplete="off"
          spellCheck={false}
          placeholder="https://coinmarketcap.com/community/post/381218535"
          aria-describedby={hintId}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-border bg-bg px-3 py-2 text-base placeholder:text-ink-3 focus:outline-2 focus:outline-offset-1 focus:outline-accent sm:text-sm"
        />
        <button type="submit" disabled={busy} className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-surface hover:opacity-90 disabled:opacity-60">
          {busy ? "Checking…" : "Check call"}
        </button>
      </div>
      <p role="status" aria-live="polite" className={`mt-2 min-h-5 text-sm ${message?.tone === "error" ? "text-bad" : "text-ink-2"}`}>
        {message?.text}
      </p>
    </form>
  );
}
