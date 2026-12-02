Real CoinMarketCap Community post pages, fetched 2026-12-02 with a plain GET,
trimmed to the `__NEXT_DATA__` path that holds the post (reactions and images removed).

- 381218535 Zarrar_404, sentiment -4.0 (Bearish), coins BTC then ELIZAOS in reading order
- 381203212 CryptoAndy_, sentiment 2.0 (Bullish), BTC
- 381188703 daniel_crypto365, sentiment -6.0 (Bearish), BTC
- 381202040 AriaNaka, sentiment 4.0, BTC

`feed-cards-vs-sentiment.jsonl`: six feed cards read in Chromium the same day, with the
Bullish/Bearish tag the card showed. Each matched the sign of the post's `sentiment`
(the `bullish` field did not).
