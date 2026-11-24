# Classifier evaluation set

`labels.jsonl` holds hand-labelled CMC Community posts, one JSON object per line:

```json
{"text": "BTC to 80k by Friday", "taggedSymbols": ["BTC"], "declaredTag": null, "isCall": true, "direction": "bullish"}
```

- `isCall`: true only if the author states their own expectation that a named coin will rise or fall.
- `direction`: `"bullish"`, `"bearish"` or `null`; scored only when `isCall` is true.

The file starts empty on purpose. Label about 150 real posts from the recorder
(include news reposts, questions and memes as negatives), then run:

```bash
OPENAI_API_KEY=... pnpm eval
```

It prints precision and recall for the call threshold at several cut-offs and the
model's direction accuracy. Update `packages/core/src/config.ts` from the result.
Until this has been run, the thresholds there are provisional and no accuracy
claim should be published.
