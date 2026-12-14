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

- `-subscribe` / `-advertise` actions dedupe by refcount when re-issued for an already-subscribed topic and tolerate an unsubscribe for an in-flight subscribe; the registry re-issues subscribe on reconnect.
- A provider calls `getDatasourceSubscriptionRegistry(pluginsManager)` (`@workspace/utils`) before it fires `DATASOURCE_READY`. The registry only hears READY from its constructor-time listener, so an earlier READY leaves `subscribe` parked forever.
- A `*.worker.ts` and every module it reaches import runtime values only from worker-safe subpaths (`@workspace/ormi-core/datasources/worker`, `@workspace/utils/<subpath>`), never a barrel that re-exports React. The barrel drags CSS into the worker chunk and the worker dies before `init`, in a production build only. `import type` is fine.
- The foxglove main-thread path for `ws://` robots on an HTTPS page is intentional: the insecure-content exception does not cover web workers, so do not force the worker path.
- Losslessness (`DatasourceTopic.lossless`) is the consumer's declaration, never the datasource's guess: a coalescing source delivers only the newest message per tick, so an accumulating widget comes up short. It is the OR across live subscribers, only rises, is not part of the wire key, and a raise on a live wire lands at the next reconnect. Every coalescing site reads it: `foxglove-source.worker.ts`, the `ws://` path in `subscription-manager.tsx`, `topic-lossless.ts` in rosbridge-suite, `loadgen-main-thread-source.tsx`.
- `AVAILABLE_TOPICS` contributors run sequentially with no isolation, so one that throws or never settles empties the list for every datasource. Return the given list on any failure, bound any wait that may never settle (a failed worker load never times out), and read settings through refs at call time.
- A `useState` updater over a collection returns `prev` when nothing changed: `DATASOURCE_READY` is re-fired on purpose, so an unconditional `new Set(prev)` is a reconnect loop.
- Key a provider's connection effect on settings content (compare JSON, read through a ref), never identity: `GlobalDataSourcesProvider` spreads a new settings object every render.
- An RPC client rejects in-flight calls on dispose; a dropped pending entry never settles and hangs the sequential topic hooks.
- A topic from `TopicCreatorDialog` exists on no wire: register it with the created-topics store (`created-topics.ts`), or no other picker sees it.
- Configuration identity (`datasource-identity.ts`) excludes the base settings fields (`id`, `title`, `enable`). Keep it behind the `@workspace/ormi-core/datasources/identity` subpath because server routes import it (same hazard as the worker rule).
- Render persisted datasource settings only through the definition's `summaryProps` allowlist, never a denylist or name heuristic: a heuristic fails open and leaks credentials (`missionControlToken`).
