import type { Metadata } from "next";
import { CLASSIFIER, GRADING, HORIZONS, LEADERBOARD, PRIMARY_HORIZON, RECORDER, VERDICT } from "@tr/core";
import { Card, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Methodology", description: "Exactly how calls are found, graded and ranked, and what the numbers cannot tell you." };

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-8">
      <h2 className="mb-2 text-lg font-semibold">{title}</h2>
      <div className="max-w-prose space-y-3 text-ink-2">{children}</div>
    </section>
  );
}

export default function MethodologyPage() {
  return (
    <>
      <PageHeader title="Methodology" lead="Every rule and threshold used on this site. The values below are read from the same configuration the pipeline runs on." />

      <Section title="1. Recording">
        <p>Every five minutes the recorder asks CoinMarketCap for the latest Community posts on the top {RECORDER.topCoins} coins by market cap and on the Community's trending tokens. In the same pass it stores one price for each tracked coin.</p>
        <p>Each API call is logged with its endpoint, parameters, HTTP status, credit cost and a SHA-256 hash of the response.</p>
      </Section>

      <Section title="2. Deciding what counts as a call">
        <p>
          A post becomes a call only if it states the author's own expectation that a named coin will rise or fall. OpenAI's Decisions API ({CLASSIFIER.model}) answers four bounded questions about the post text: is it a call, which direction, how specific, and is it a news repost.
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Call probability must be at least {CLASSIFIER.minCallProbability}.</li>
          <li>News-repost probability must be at most {CLASSIFIER.maxNewsRepostProbability}.</li>
          <li>If the author tagged the post Bullish or Bearish, that tag is the direction. Otherwise the model's direction is used only at confidence {CLASSIFIER.minDirectionConfidence} or higher.</li>
          <li>If the model refuses or fails, the post is marked unclassified. It is never counted as "not a call".</li>
        </ul>
        <p>The model reads text. It never produces a price, a return, a hit rate or a verdict.</p>
      </Section>

      <Section title="3. Grading">
        <p>
          A call is graded at {HORIZONS.map((h) => h.key).join(", ")} after the post. The headline figures use {PRIMARY_HORIZON}.
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong className="text-ink">Result</strong> is the coin's percentage move from the post to the horizon, sign-flipped for bearish calls.
          </li>
          <li>
            <strong className="text-ink">vs BTC</strong> subtracts the same stance on Bitcoin over the same window, so a bullish call in a rising market is not credited for the market.
          </li>
          <li>
            A result within ±{GRADING.flatBandPct}% is <strong className="text-ink">flat</strong>: neither hit nor miss.
          </li>
          <li>
            Prices come from our own snapshots. If no snapshot lies within {GRADING.snapshotToleranceMs / 60_000} minutes of the needed time, the outcome is recorded as <strong className="text-ink">no price</strong>, not as zero.
          </li>
        </ul>
      </Section>

      <Section title="4. Ranking authors">
        <p>
          Hit rate is hits divided by hits plus misses. Authors are ranked by the lower bound of the 95% Wilson interval of that rate, which rewards a long consistent record over a short lucky one. An author needs {LEADERBOARD.minGradedCalls} decided calls to be ranked.
        </p>
      </Section>

      <Section title="5. The verdict">
        <p>The verdict is issued when a call is posted, from fixed rules over the author's record at that moment:</p>
        <Card className="p-4">
          <ol className="list-decimal space-y-1.5 pl-5 text-sm">
            <li>
              No decided calls on record: <strong className="text-ink">No record</strong>.
            </li>
            <li>
              Fewer than {VERDICT.minRecord} decided calls: <strong className="text-ink">Skip</strong>.
            </li>
            <li>
              Upper bound of the hit rate below {VERDICT.fadeUpperBound * 100}%: <strong className="text-ink">Fade</strong>.
            </li>
            <li>
              The coin already moved {VERDICT.lateDriftPct24h}% in 24 hours or {VERDICT.lateDriftPct1h}% in one hour in the call's direction: <strong className="text-ink">Skip</strong> (late call).
            </li>
            <li>
              Lower bound of the hit rate at or above {VERDICT.followLowerBound * 100}%, and the post gives at least a direction: <strong className="text-ink">Follow</strong>.
            </li>
            <li>
              Anything else: <strong className="text-ink">Skip</strong>.
            </li>
          </ol>
        </Card>
        <p>The home page shows how calls under each verdict actually turned out, so the rules themselves are graded in public.</p>
      </Section>

      <Section title="Limitations">
        <ul className="list-disc space-y-1 pl-5">
          <li>Results are before fees, slippage and funding. A small positive average may not survive trading costs.</li>
          <li>An author is identified by nickname, the only identifier the API provides. A renamed account starts a new record.</li>
          <li>Only posts on tracked coins are recorded, and a post is seen only once it appears in the latest-posts feed.</li>
          <li>The record starts when recording started. Short histories make every rate uncertain; the plausible range shows how uncertain.</li>
          <li>Classifier thresholds are provisional until fitted against a hand-labelled sample.</li>
          <li>A past hit rate does not predict future calls. Nothing here is financial advice.</li>
        </ul>
      </Section>
    </>
  );
}
