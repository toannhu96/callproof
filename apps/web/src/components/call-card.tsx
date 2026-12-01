import Link from "next/link";
import type { FeedItem } from "@tr/db";
import { excerpt, signedPct, usd } from "@/lib/format";
import { Avatar, Card, DirectionChip, HitRate, ResultChip, Time, VerdictChip } from "./ui";

/** One call: who said what about which coin, our verdict at the time, and how it turned out. */
export function CallCard({ item, showAuthor = true }: { item: FeedItem; showAuthor?: boolean }) {
  const decided = (item.authorHits ?? 0) + (item.authorMisses ?? 0);
  return (
    <Card className="p-4">
      <div className="flex items-start gap-3">
        {showAuthor ? <Avatar name={item.nickname} /> : null}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            {showAuthor ? (
              <Link href={`/author/${item.authorId}`} className="truncate font-semibold hover:underline">
                {item.nickname}
              </Link>
            ) : null}
            {showAuthor ? (
              <span className="text-sm">
                <HitRate hits={item.authorHits ?? 0} decided={decided} />
              </span>
            ) : null}
            <span className="ml-auto text-sm">
              <Time date={item.postTime} errorMs={item.timeErrorMs} />
            </span>
          </div>

          <p className="mt-2 text-[15px] break-words">{excerpt(item.text)}</p>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-surface-2 px-2 py-0.5 text-xs font-semibold">{item.symbol}</span>
            <DirectionChip direction={item.direction} />
            <span className="text-xs text-ink-3" aria-hidden="true">
              →
            </span>
            <span className="sr-only">Verdict:</span>
            <VerdictChip verdict={item.verdict} />
            <span className="sr-only">Outcome after 24 hours:</span>
            <ResultChip status={item.outcomeStatus} result={item.result} />
            {item.outcomeStatus === "graded" ? <span className="num text-sm text-ink-2">{signedPct(item.directionalReturnPct)} in 24h</span> : null}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-3">
            <span className="num">Price at post: {usd(item.entryPrice)}</span>
            <Link href={`/call/${item.callId}`} className="font-medium text-accent underline underline-offset-2">
              See the evidence
            </Link>
          </div>
        </div>
      </div>
    </Card>
  );
}
