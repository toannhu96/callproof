# Limitations

The same list is shown to users on `/methodology`.

- Results are before fees, slippage and funding.
- Coverage is the posts people have checked by link. An author's record is a sample of their calls, chosen by whoever pasted the links.
- The direction is the Bullish/Bearish tag CoinMarketCap shows, read from the sign of `sentiment` in the post page data. Whether the author picks it is undocumented.
- Authors are identified by their CoinMarketCap handle; a renamed account starts a new record.
- Entry and exit prices are CoinMarketCap's 5-minute history, nearest point within 20 minutes. With no point in range the outcome is "no price", never zero.
- "Price now" is context, refreshed at most every five minutes. It is never a grade.
- If CoinMarketCap changes or blocks its post pages, checking links stops until the reader is updated. Existing calls are unaffected.
- Short histories make every rate uncertain; the Wilson interval shows by how much.
- Classifier thresholds are provisional until fitted on hand-labelled posts.
- The verdict rules are simple by design and have not been tuned on real data.
