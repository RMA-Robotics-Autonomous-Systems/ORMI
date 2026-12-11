---
paths:
    - "**/*.{ts,tsx}"
---

# React, state and the React Compiler

Part of the ORMI rulebook (`AGENTS.md`); same authority.

- One Jotai store, `appStore` (`packages/ormi-core/src/store.ts`): every atom writer outside React (transforms such as `processTFMessage`, `setRemoteCalls`, future subsystems) targets it, never `getDefaultStore()` / `createStore()`. A write to a store the `<Provider>` does not bind is invisible to `useAtomValue` and silently reads empty. Hooks pin it: `useAtomValue(atom, { store: appStore })`.

- React Compiler and external mutable stores: the app builds with `reactCompiler: true`, which drops no-op reads. Never key a `useMemo` on a version counter while the body reads a module-level store (`void version; …, [version]`): the dead read is stripped and the memo freezes (this stranded every TF widget on stale data in production). Use `useSyncExternalStore` with an identity-stable, change-fresh snapshot and consume it as a real dependency (reference: `packages/ormi-core/src/transforms/transform-hooks.tsx`).

- React Compiler coverage: the compiler silently skips what it cannot compile (no error, just no memos), so the gate is `apps/web/__tests__/react-compiler-coverage.test.ts`, which compiles every non-test `.ts`/`.tsx` under `apps/web`, `packages/*/src`, `plugins/*/src` and fails on any bailout with `path: line: reason`.
    - Lint misses most: `try` with `finally`, `throw` or a conditional/optional chain inside a `try` in the component, dynamic `import()`, `x++` on a captured variable, use before declaration, refs read or written during render, a mutated hook value, a TS non-null on an assignment target.
    - Fixes: move a `try` body out with `attempt` / `attemptAsync` (`@workspace/utils/attempt`); sync a ref in its own effect.
    - An `eslint-disable` of `react-hooks/exhaustive-deps` or `rules-of-hooks` skips the whole function and is reported: satisfy the rule instead. Other `react-hooks/*` directives do not skip compilation.
    - Exceptions live in the test's `ALLOWED_BAILOUTS` (today `packages/ormi-core/src/dashboard/state/use-dashboard-actions.ts`, owner decision). A new one needs the owner and a reason; an entry that starts compiling fails the test.
