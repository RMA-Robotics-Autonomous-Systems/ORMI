---
paths:
    - "**/*.tsx"
    - "**/*.css"
    - "apps/web/themes/**"
---

# UI copy, theming, motion and CSS

Part of the ORMI rulebook (`AGENTS.md`); same authority.

- UI copy states facts, never reasons: every user-visible string (JSX text, `title`, `aria-label`, `placeholder`, errors, empty states, confirm dialogs, config-schema `title`/`description`) says what is and what to do. No em dash (use a period, colon, comma or parentheses; empty value is `n/a`), no "because/so that" clause, no text that describes clicking or repeats its label or heading. Keep: what is wrong, the next step, safety warnings (an unconfirmed STOP names the mission and says the robot may still be moving), validation errors naming the field, what a destructive action loses. A control that changed state by itself says why in a few words ("Plan approved: view only"). Comments and JSDoc are exempt. Enforced by `findUiCopyViolations` (`packages/ui/src/lib/testing/ui-copy.ts`): every package and plugin with strings adds a four-line `ui-copy.test.ts` (copy `plugins/ormi-c2-control/src/ui-copy.test.ts`); never a private copy of the scan.

- Colours come from theme tokens, never a palette or hex: a literal like `bg-green-100` or `bg-black` ignores both theme sources (next-themes' `dark` class and the runtime preset `<style id="dynamic-theme-preset">`, which changes no class).
    - Tailwind: status tokens `success` / `warning` / `info` / `destructive`; neutrals `foreground` / `muted` / `border` (`bg-foreground/10`, never `bg-black/10`); a tinted banner is `border-<status>/40 bg-<status>/10`, body `text-foreground`, colour on the icon.
    - `--warning` is a fill: warning text and icons are `text-warning-text`. `text-white` on solid `bg-destructive` and `bg-black/50` scrims are fine.
    - Canvas, WebGL, SVG, MapLibre paint and chart libs read colours through `useThemeColors` / `resolveThemeColor` (`@workspace/ui/hooks/use-theme-colors`): Three.js cannot parse `oklch`, and keying on `resolvedTheme` alone misses preset changes.
    - Chrome follows the theme, meaning does not: axes X/Y/Z, series, recorded-vs-replayed, mission-geometry roles, contact categories and stored settings are fixed (reference: `plugins/teodor-emi-extension/src/charts/emi-theme.ts`). A layer that must contrast with a basemap is meaning.
    - The command affordance is the warning token by decision; it must stay distinct from the neutral display affordance (safety property).

- Tailwind sources come from one stylesheet: `packages/ui/src/styles/globals.css` is the only entry, and its `@source` globs resolve relative to that file (`plugins/` is `../../../../plugins`). A wrong glob fails silently (plugin classes missing, diagnosed as N styling bugs). Verify a class against the served CSS. `--color-*` variables are `@theme inline` and not emitted at runtime: inline styles and SVG read `var(--destructive)`, never `var(--color-destructive)` (resolves to nothing, paints black).

- Third-party CSS is themed on arrival: library stylesheets (`maplibre-gl.css`, `@xyflow/react/dist/style.css`) bring hardcoded `#fff` surfaces. Override once in `packages/ui/src/styles/globals.css`, keyed to win on specificity (`.maplibregl-map .maplibregl-popup-content`) and in raw tokens (`var(--popover)`). A library with a theme prop gets one (`colorMode`) and its own-surface sub-components get tokens (`<MiniMap>` `nodeColor` / `bgColor` / `maskColor`, `mission-graph-editor.tsx`). A library's font variable is bridged to `var(--font-body)` (FlexLayout's `--font-family`). An overlay over a map must not cover the MapLibre attribution (bottom-right, a licence requirement; `MapChrome` default sits above it).

- Presets change shape through tokens, never selectors: a preset (`apps/web/themes/*.css`) holds `:root` and `.dark` blocks only (`apps/web/__tests__/theme-presets.test.ts`). Everything a preset changes (type, radius, corner shape, border width, elevation, display-type effects, texture, frame; never motion) is a variable with its default on `:root` in `packages/ui/src/styles/globals.css`, whose comment block is the contract. A preset that needs a per-class override or a `data-slot` selector is missing a token: add the token, and its default must reproduce the stock look in both modes (check computed styles).
    - No token is redeclared lower in the tree (a same-named variable on `.flexlayout__layout` shadows `:root`). Typographic override tokens default to `initial` and live in `@layer base`.
    - Frame gutter is split: `.ormi-frame` padding plus a margin on `.flexlayout__tabset`, splitters pulled back by `splitterSize`. Never padding on `.flexlayout__tabset_container` (weighted `flex-basis: 0` items drift on drag). Pinned by `frame-geometry.test.ts`.
    - `--elevation-*` compose a `box-shadow` list with the focus ring: "no shadow" is `0 0 #0000`, never `none`.
    - A panel's inset light is `--panel-inner-shadow` (a `pointer-events: none` layer at `z-index: 1`), never inset in `--panel-elevation`; `.flexlayout__tab` is `isolation: isolate`.
    - Fonts are bundled: a preset names only `--font-*` faces declared in `apps/web/app/layout.tsx` from `apps/web/assets/fonts`; never `@import` or a web font URL (robots run offline). Only the body face is preloaded.
    - Controls keep their geometry: a pill is `rounded-[var(--radius-pill)]`, never `rounded-full`; a token edge (`--action-border-color`) is an inset outline, not a border.

- Motion is the UI's own state, never the data's: motion tokens (`--motion-fast` / `-base` / `-layout` / `-exit`, `--motion-ease`, `--press-scale`; contract in `globals.css`) time presses, toggles, hovers, overlays, tabs and accordions only. Asserted by `apps/web/__tests__/theme-motion.test.ts`.
    - Data is never animated: no motion inside a widget body that renders live values. Exception: the status indicators (`int-status-indicator.tsx`, `cond-status-indicator.tsx`), by owner decision.
    - Nothing loops for decoration. The one sanctioned loop is the next-step cue, spelled `ATTENTION_CLASS` (`packages/ormi-core/src/dashboard/components/attention.ts`): only while the structural state holds, `motion-safe:`, with a static ring half. A state that is wrong rather than next says so in words.
    - Motion never delays input: CSS transitions and keyframes only, enter and exit under 300ms. Camera moves (MapLibre, xyflow) are exempt from the ceiling but honour reduced motion (xyflow via `useMotionTiming`, `cameraMs` in `mission-graph-editor.tsx`).
    - One motion for every theme: no preset declares a motion token. `prefers-reduced-motion` zeroes durations and sets the press give to 1. Use `motion-pop` for overlays and `duration-(--motion-base)`, never `duration-200` / `ease-in-out`. Sheets use `--motion-ease`, not the emphasis curve. A press is `scale`, never a size change; segmented controls use `useSlidingIndicator`; JS-driven motion (dnd-kit) reads `useMotionTiming`.
    - `motion-page-in` goes on document pages only, never on a wrapper of live widgets, never via `key` or `template.tsx`. `Progress` and `CollapsibleContent` stay still unless `animated` is set (both sit in widget bodies).

- Corners and display type are tokens, and neither reaches data: `--corner-shape` (default `round`) is applied once in `globals.css` `@layer base` to everything with a token radius, so a preset writes `bevel` with no component edit; `rounded-full` / `rounded-[50%]` reset to `round` (they mean circle). Never cut a corner with `clip-path` (clips elevation and focus ring). `--display-text-shadow` (default unset) dresses h1-h4, card/dialog/sheet titles and FlexLayout tab titles, and is excluded inside panel bodies (`.flexlayout__tab`, `.react-grid-item`) and fields. Never animated. Presets list in `apps/web/themes/themes.json` key order (`mergeThemeMetadata`); the default is `defaultThemeId` in `apps/web/app/layout.tsx`.

- Navbar items are centred by the host: `NavbarItem` portals into a `flex h-full items-center` wrapper (`packages/ui/src/combined/navbar/navbar-provider.tsx`), so callers never add `items-center`; `.app-frame-bar` splits vertical padding evenly. Verify by measuring centres in more than one preset.
