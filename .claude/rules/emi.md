---
paths:
    - "plugins/teodor-emi-extension/**"
    - "plugins/ormi-emi-bag-analyzer/**"
---

# EMI cockpit and bag analyzer

- Extend derived columns over the append-only store, never re-sweep from index 0 on each commit (quadratic in session length, reads as a leak). Reference: `detector/stream.ts`.
    - Streaming needs every stage causal. Prove it with a chunk-boundary equivalence test (`detector/__tests__/stream.test.ts`) asserting the work done, not wall-clock.
    - The cache key is the store object, not its id (`EmiRunBuilder.reset()` reuses the id).
    - A centred series has a provisional tail rewritten in place: never cache, persist or export from it.
    - Publish exact-length views over over-allocated buffers with the count carried in the result; dividing it out of an array length draws a plausible flat curve.
- A shared view window has a mode, never nullable bounds (`state/emi-view.ts`): `full` / `follow{width}` / `pinned{t0,t1}`, or a zoomed window stops following new samples.
    - One resolver turns mode plus live extent into numbers and clamps; the state keeps the unclamped intent.
    - Re-arm follow on `requestedT1 >= f1` with no tolerance.
    - Follow is keyed on the committed extent alone, never the source.
