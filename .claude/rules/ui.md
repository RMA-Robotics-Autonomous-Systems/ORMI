---
paths:
    - "**/*.tsx"
    - "**/*.css"
    - "apps/web/themes/**"
---

# UI copy, theming, motion and CSS

- UI copy states facts and next steps, never reasons: no em dash, no "because/so that" clause. Safety warnings stay (an unconfirmed STOP names the mission and says the robot may still be moving). `findUiCopyViolations` enforces it; each package or plugin with strings adds a `ui-copy.test.ts` copied from `plugins/ormi-c2-control/src/ui-copy.test.ts`, never a private scan.
- Colours come from theme tokens, never a palette or hex. The runtime preset swaps a `<style>` tag and changes no class, so a literal like `bg-green-100` ignores it. Warning text and icons are `text-warning-text` (`--warning` is a fill).
    - Canvas, WebGL, SVG, MapLibre paint and chart libs read colours through `useThemeColors` / `resolveThemeColor` (`@workspace/ui/hooks/use-theme-colors`): Three.js cannot parse `oklch`.
    - Chrome follows the theme, meaning does not: axes, series, mission-geometry roles, contact categories stay fixed (reference: `plugins/teodor-emi-extension/src/charts/emi-theme.ts`).
    - The command affordance is the warning token by decision and must stay distinct from the neutral display affordance (safety).
- `packages/ui/src/styles/globals.css` is the only Tailwind entry and its `@source` globs resolve relative to it. A wrong glob fails silently (plugin classes missing). `--color-*` variables are `@theme inline` and not emitted at runtime: inline styles and SVG use `var(--destructive)`, never `var(--color-destructive)` (paints black).
- Third-party CSS (`maplibre-gl.css`, xyflow) brings hardcoded `#fff` surfaces: override once in `globals.css`, in raw tokens. An overlay over a map must not cover the MapLibre attribution (licence requirement).
- Presets change shape through tokens, never selectors; `globals.css` documents the token contract. A preset needing a per-class or `data-slot` override is missing a token, and its default must reproduce the stock look.
    - Never redeclare a token lower in the tree (it shadows `:root`).
    - `--elevation-*` compose with the focus ring: "no shadow" is `0 0 #0000`, never `none`.
    - Fonts are bundled (declared in `apps/web/app/layout.tsx`); never `@import` a web font, robots run offline.
    - A pill is `rounded-[var(--radius-pill)]`, never `rounded-full`.
- Motion is the UI's own state, never the data's: no animation inside a widget body that renders live values (the status indicators are the owner-approved exception), nothing loops for decoration except `ATTENTION_CLASS`, and motion never delays input. Use the motion tokens (`duration-(--motion-base)`, `motion-pop`), not `duration-200`; no preset declares one. `motion-page-in` goes on document pages only, never on a wrapper of live widgets or via `key` / `template.tsx`.
- Corners and display type never reach data: never cut a corner with `clip-path` (clips elevation and focus ring); `--display-text-shadow` is excluded inside panel bodies and fields.
