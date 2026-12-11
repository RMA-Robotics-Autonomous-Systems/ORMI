---
paths:
    - "plugins/teodor-emi-extension/**"
    - "plugins/ormi-emi-bag-analyzer/**"
---

# EMI cockpit and bag analyzer

Streaming derived data and shared time windows. Part of the ORMI rulebook (`AGENTS.md`); same authority.

- Derived columns over an append-only store are extended, never re-swept: re-deriving from index 0 on every commit (`COMMIT_MS = 100`, `state/emi-store.ts`) is quadratic in session length (27 ms per pass at 1 min, 617 ms at 20 min) and reads as a leak. Reference: `detector/stream.ts`.
    - Boundary is output size: a stage with `O(n)` output is streamed, one with `O(results)` output is recomputed whole.
    - Streaming needs every stage causal (windows look backwards, stride phase absolute from index 0). Prove it with a chunk-boundary equivalence test asserting `===`, over schedules with one sample, zero-length chunks, the real arrival rate and sizes coprime with every stride (`detector/__tests__/stream.test.ts`). Assert the work (`samplesSwept === n`), never wall-clock.
    - The cache key is the store object, not its id: `EmiRunBuilder.reset()` mints a new object under the same id. Key on the clamped derived windows, not raw parameters.
    - A centred series has a provisional tail rewritten in place: never cache, persist or export from it.
    - Publish exact-length views over over-allocated buffers and have the result carry its count; dividing it out of an array length reads zeros and draws a plausible flat curve.
- A shared view window has a mode, `null` is not one (`state/emi-view.ts`, test `state/__tests__/emi-view.test.ts`): `full` / `follow{width}` / `pinned{t0,t1}`, never nullable absolute bounds, or a zoomed window stops following new samples and the panel looks frozen.
    - One resolver turns mode plus live extent into two numbers (no derived booleans); one reducer owns every transition. Gestures pass an explicit anchor and an unclamped request: the resolver clamps, the state keeps the intent (`follow{60}` on a 30 s run shows 30 s now, 60 s later).
    - Re-arm on `requestedT1 >= f1` before clamping, with no tolerance (an epsilon is rate-dependent and would re-arm a window deliberately pinned at the end).
    - A button anchors on the mode (live edge while at it, window centre otherwise), never on the direction; a wheel anchors on the pointer.
    - Follow is keyed on the extent alone, never the source (live, replay and finished recording share one path). The extent comes from the committed count, not the producer's live one.
