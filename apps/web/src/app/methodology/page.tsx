import type { Metadata } from "next";
import { CLASSIFIER, GRADING, HORIZONS, LEADERBOARD, PRIMARY_HORIZON, RECORDER, VERDICT } from "@tr/core";
import { Card, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Methodology", description: "Exactly how calls are found, graded and ranked, and what the numbers cannot tell you." };

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-8">
      <h2 className="mb-2 text-lg font-bold">{title}</h2>
      <div className="max-w-prose space-y-3 text-ink-2">{children}</div>
    </section>
  );
}

export default function MethodologyPage() {
  return (
    <>
      <PageHeader title="Methodology" lead="Every rule and threshold used on this site. The values below are read from the same configuration the pipeline runs on." />

      <Section title="1. Recording">
        <p>
          Posts come from links. Anyone can paste a CoinMarketCap Community post link on the home page. Our server then reads that one public post page, as a link preview would, and takes the post from CoinMarketCap&apos;s own page data: the author&apos;s handle, the coins it tags, the Bullish/Bearish tag, the exact time and the text. Only the post id is taken from what was pasted; the page fetched is always the canonical coinmarketcap.com address. There is no crawling. CoinMarketCap&apos;s API plan available to this project (Startup) does not include the Community endpoints.
        </p>
        <p>A post is stored once. Checking the same link again shows the stored call and changes nothing.</p>
        <p>
          Prices come from the CoinMarketCap API. When a post is checked, its entry price and the prices one hour and one day before are fetched from CoinMarketCap&apos;s 5-minute price history, along with the price at every horizon that has already passed. Once a day the recorder also stores one price for the top {RECORDER.topCoins} coins and {RECORDER.trendingTokens} trending coins.
        </p>
        <p>
          Call pages also show the coin&apos;s price now, from CoinMarketCap&apos;s latest quote. It is refreshed at most every five minutes and is shown for context only: it is never a grade.
        </p>
        <p>Each API call is logged with its endpoint, parameters, HTTP status, credit cost and a SHA-256 hash of the response.</p>
      </Section>

      <Section title="2. Post times and direction">
        <p>The post page carries the exact time a post was made, so every horizon, including 1 hour, is graded from that moment.</p>
        <p>
          The direction is the Bullish/Bearish tag CoinMarketCap shows on the post card. The page data has no field named for it; the tag matched the sign of the post&apos;s <code>sentiment</code> value in every post we checked (negative is Bearish, positive is Bullish, zero is no tag). Whether the author picks that tag or CoinMarketCap assigns it is not documented, so this site calls it CoinMarketCap&apos;s tag, not the author&apos;s. Posts without a tag are read by the classifier below.
        </p>
        <p>Calls recorded by an earlier version came from the page&apos;s relative age (&ldquo;2h&rdquo;, &ldquo;Nov 17&rdquo;) and carry a time error. For those, a horizon is graded only if the error is at most a quarter of it, and the others show &ldquo;Not graded&rdquo;.</p>
      </Section>

      <Section title="3. Deciding what counts as a call">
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

      <Section title="4. Grading">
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
            Prices come from our snapshots of CoinMarketCap quotes. If no snapshot lies within {GRADING.snapshotToleranceMs / 60_000} minutes of the needed time, the outcome is recorded as <strong className="text-ink">no price</strong>, not as zero.
          </li>
        </ul>
      </Section>

      <Section title="5. Ranking authors">
        <p>
          Hit rate is hits divided by hits plus misses. Authors are ranked by the lower bound of the 95% Wilson interval of that rate, which rewards a long consistent record over a short lucky one. An author needs {LEADERBOARD.minGradedCalls} decided calls to be ranked.
        </p>
      </Section>

      <Section title="6. The verdict">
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
          <li>Coverage is the posts people have checked. A post nobody checked is not recorded, so an author&apos;s record is a sample of their calls, chosen by whoever pasted the links, not all of them.</li>
          <li>Post data comes from CoinMarketCap&apos;s page, not from the person who pasted the link, so it cannot be edited on the way in. Every call links to the original post so it can be checked.</li>
          <li>An author is identified by their CoinMarketCap handle. A renamed account starts a new record.</li>
          <li>If CoinMarketCap changes its page format, checking links stops working until this site is updated; existing calls are unaffected.</li>
          <li>The record starts when recording started. Short histories make every rate uncertain; the plausible range shows how uncertain.</li>
          <li>Classifier thresholds are provisional until fitted against a hand-labelled sample.</li>
          <li>A past hit rate does not predict future calls. Nothing here is financial advice.</li>
        </ul>
      </Section>
    </>
  );
}
