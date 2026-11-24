# Limitations

The same list is shown to users on `/methodology`.

- Results are before fees, slippage and funding.
- Authors are identified by nickname; a renamed account starts a new record.
- Only posts on tracked coins are recorded, and only once they appear in the latest-posts feed.
- A call's entry price is our nearest snapshot within 20 minutes of the post. With no snapshot in range, the call is recorded with no price and its outcome is "missing", never zero.
- The record starts when recording started. Short histories make every rate uncertain; the Wilson interval shows by how much.
- Classifier thresholds are provisional until fitted on hand-labelled posts.
- The verdict rules are simple by design and have not been tuned on real data.
