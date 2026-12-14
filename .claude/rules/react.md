---
paths:
    - "**/*.{ts,tsx}"
---

# React, state and the React Compiler

- Atom writers outside React target `appStore` (`packages/ormi-core/src/store.ts`), never `getDefaultStore()` / `createStore()`, and hooks pass `{ store: appStore }`. A write to a store the `<Provider>` does not bind reads as empty with no error.
- Never key a `useMemo` on a version counter while the body reads a module-level store (`void version; …, [version]`). The compiler strips the dead read and the memo freezes in production. Use `useSyncExternalStore` (see `packages/ormi-core/src/transforms/transform-hooks.tsx`).
- The compiler skips what it cannot compile without an error. `apps/web/__tests__/react-compiler-coverage.test.ts` fails on any bailout. An `eslint-disable` of `react-hooks/exhaustive-deps` or `rules-of-hooks` skips the whole function; satisfy the rule instead. A new `ALLOWED_BAILOUTS` entry needs the owner.
