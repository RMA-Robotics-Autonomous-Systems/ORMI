---
paths:
    - "packages/ormi-core/src/datasources/**"
    - "packages/ormi-plugins/**"
    - "packages/utils/src/datasource-subscription-registry.ts"
    - "packages/utils/src/message-coalescer.ts"
    - "packages/utils/src/coalesced-publisher.ts"
    - "plugins/*/src/export.ts"
    - "plugins/*/src/export.tsx"
    - "plugins/*/src/**/*source*"
    - "plugins/*/src/**/*.worker.ts"
    - "plugins/*/src/**/*subscription*"
    - "plugins/*/src/**/*available-topics*"
    - "plugins/*/src/**/*lossless*"
    - "apps/web/app/api/datasources/**"
    - "apps/web/__tests__/datasource-summary-props.test.tsx"
---

# Datasources, transports and workers

Datasource providers, subscriptions, workers, topic contributors, stored datasource configuration. Part of the ORMI rulebook (`AGENTS.md`); same authority.

- Subscribe/advertise idempotency: `-subscribe` and `-advertise` actions must dedupe by refcount when re-issued for an already-subscribed topic, and tolerate an unsubscribe for an in-flight subscribe. The subscription registry re-issues subscribe on reconnect and re-flush.

- Core enforces `settings.enable`: a disabled datasource's provider is never mounted (`isDatasourceEnabled` / `mountedDatasourceEntries`, `global-datasource-provider.tsx`) and its status is `disabled`, which widgets read as offline. A provider never checks `enable` itself. Pinned by `datasources/__tests__/datasource-enable.test.tsx`.

- Registry-before-READY: a datasource provider calls `getDatasourceSubscriptionRegistry(pluginsManager)` (`@workspace/utils`) **before** it fires `DATASOURCE_READY`. The registry only learns readiness from its own constructor-time `DATASOURCE_READY` listener; a READY fired earlier is never heard, `subscribe` parks forever, and the datasource connects and delivers nothing. Never rely on a consumer to build it first. The call is memoised per manager, so calling it eagerly is free.

- Worker entrypoint imports: a `*.worker.ts` and every module it reaches import **runtime values** only from worker-safe subpaths (`@workspace/ormi-core/datasources/worker`, `@workspace/ormi-core/transforms/coordinate-systems`, `@workspace/utils/<subpath>`), never from a barrel that re-exports React (`@workspace/ormi-core/datasources`, `@workspace/utils`). A barrel reaches `react-grid-layout/css/styles.css`; the CSS lands in the worker's chunk list, the chunk loader `importScripts()` it, and the worker dies before `init` (every panel offline). **Invisible in dev, fatal only in a production build.** `import type` is fine. Core's `datasources/worker/rpc.ts` and `host.ts` import `@workspace/utils/metrics`, never the barrel. Verify by walking every transitive import of the worker (not only the entry), or grep the emitted worker chunk in a production build for a React-barrel specifier.

- HTTPS + `ws://` robots: the foxglove main-thread fallback for insecure URLs is intentional; do not force the worker path. The browser's insecure-content exception covers the document, not web workers, so a worker WebSocket to `ws://` is impossible in production. Optimise `ws://` on the main-thread path; the worker path stays for `wss://` and HTTP deployments.

- Main-thread decode budgeting: coalesce-to-latest-before-decode only relieves topics faster than the drain rate. Expensive payloads (PointCloud2) also need a per-topic decode-rate cap (coalesce to the LATEST above the ceiling, never drop the newest) and a per-tick decode time budget that yields the event loop. Shed frames stay visible through the produced-vs-delivered drop ratio, never hidden. Reference: `plugins/ormi-foxglove/src/subscription-manager.tsx`.

- Losslessness is the consumer's declaration (`DatasourceTopic.lossless`, beside `bufferSize`), never the datasource's guess: a coalescing datasource delivers only the newest message per tick unless the subscriber sets it, and a widget that accumulates (survey, recorder, analyser) silently comes up short. A topic is one wire shared by N subscribers, so the flag is the **OR** across live intents, **only ever rises**, and is **not part of the wire key**. Mark only what is genuinely accumulated. Limit: `-subscribe` fires on a wire's 0 to 1 transition and on re-flush, so raising the flag on a live wire lands at the next reconnect; subscribe with it from the start. Every coalescing site reads the flag and changes together: `foxglove-source.worker.ts` and the `ws://` path in `subscription-manager.tsx`, `isLosslessTopic` (`plugins/ormi-rosbridge-suite/src/topic-lossless.ts`, fed by `losslessTopicsRef` in `rosbridge-suite-source.tsx`), and `loadgen-main-thread-source.tsx`.

- `AVAILABLE_TOPICS` contributors are total: the hook runs sequentially across every datasource with no isolation (`applyFilterAsync`, `packages/ormi-plugins/src/plugins/plugins-manager.ts`), so one contributor that throws or never settles empties the topic list for every datasource until reload. A contributor returns the list it was given on any failure, bounds any wait that may never settle (a worker that fails to load never times out, and `try`/`catch` does not help), and remembers a failed init instead of re-throwing it forever. It is a pull filter: resolve settings and state at call time through refs, never from the registering effect's closure.

- A `useState` updater over a collection returns `prev` when nothing changed: `GlobalDataSourcesProvider`'s output is memoised on `readyDatasources` / `datasourceStatuses`, and a new identity rebuilds every provider's props. `DATASOURCE_READY` is idempotent and re-fired on purpose (foxglove, once per stable connection window), so an unconditional `new Set(prev)` is an unbounded reconnect loop.

- A datasource provider keys its connection effect on settings **content**, never identity: `GlobalDataSourcesProvider` spreads `{...datasource.settings}`, a new props object per render. Compare the JSON content and read the value through a ref. Keying on identity rebuilds a worker or robot connection whenever an unrelated datasource connects or the Datasources dialog opens.

- An RPC client rejects in-flight calls on dispose (`datasources/worker/rpc.ts`): a dropped pending entry is a promise that never settles, and these are awaited inside the sequential topic hooks, so it hangs the chain invisibly. A test asserting that a promise "never settles" asserts the bug.

- A created topic is registered, never just returned: a topic from `TopicCreatorDialog` exists on no wire, so declare it with the created-topics store (`packages/ormi-core/src/datasources/created-topics.ts`), which contributes it to `AVAILABLE_TOPICS` last and notifies listeners. Handing it back through `onTopicCreated` alone left it invisible to every other picker, the topics panel and the routing index. Two entry kinds: **declared** (operator-created, lives for the session) and **retained** (a live `PublisherDataSourcesProvider` advertises it, refcounted, released on unmount). Process state, not persisted.

- Configuration identity excludes the base settings fields: two instances are the same configuration when `datasource_id` matches and their settings match with the `DatasourceProviderSettings` base fields (`id`, `title`, `enable`) removed. The exclusion set is derived from that interface by an exhaustive mapped type, never a literal list. Canonicalisation sorts object keys recursively, never sorts arrays, and treats `undefined` as absent. A field the row cannot display belongs out of the key. Lives in `packages/ormi-core/src/datasources/datasource-identity.ts`, kept React-, icon- and barrel-free behind the `@workspace/ormi-core/datasources/identity` subpath because server routes import it (same hazard as the worker-import rule). It is not `datasource-configured.ts`, which answers "has anybody touched this instance?" with its own comparison.

- Stored settings are never rendered as a free-form summary: a surface showing values from a persisted `settings` blob renders only the allowlist the definition declares, `DatasourceDefinition.summaryProps` (`datasource-interface.ts`), resolved by the pure `resolveDatasourceSummary` in `components/known-datasource-list.tsx`. Never a denylist or a name heuristic (`/token|secret|password/i`): it fails open and the failure is a credential leak (`c2-control-source` carries `missionControlToken` next to the declared `missionControlUrl`). No fallback: a definition that declares nothing displays nothing. Truncation is CSS, not a JS slice. The heuristic lives only as a test, `apps/web/__tests__/datasource-summary-props.test.tsx`, which fails closed on a credential-like or undeclared key; never move it into the renderer.

- A suggestion filters what it cannot honour; a restore names it: a surface that only proposes datasource configurations silently omits any whose definition this build lacks (the server has no `DATASOURCES_LIST`, so the UI filters client-side), whereas restoring committed work follows the stale-configuration rule in `widgets.md`. A configuration the current dashboard already carries is **marked, not hidden** ("Already in this dashboard", sorted last, compared against live state).
