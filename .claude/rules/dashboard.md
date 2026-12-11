---
paths:
    - "packages/ormi-core/src/dashboard/**"
    - "apps/web/components/advanced/**"
    - "apps/web/app/(home)/dashboard/**"
    - "apps/web/app/api/workspaces/**"
    - "plugins/**/page/**"
---

# Dashboard shell, FlexLayout and persistence

Layout engines, panel motion, autosave, persisted defaults. Part of the ORMI rulebook (`AGENTS.md`); same authority.

- Panel motion is FLIP on the real panels, never the View Transitions API: a layout change plays each moved tabset from its old rect to its new one with the Web Animations API (`flex-layout/panel-motion*.ts`, `hooks/usePanelMotion.tsx`, all under `packages/ormi-core/src/dashboard/components/`). A snapshot would freeze every canvas and live value for its length. Constraints:
    - Animate only `transform` / `opacity` / `clip-path`, never `width` / `height`: a widget lays out once at its final size. A shrink starts inside its old rect, never at the old corner.
    - A splitter never animates, and a pointer press or area resize ends running motion: `isAnimatedLayoutAction` (`panel-motion.ts`) is the one gate.
    - FlexLayout must never measure a moving element: a probe in each tabset's `leading` slot detaches the animation effects (`effect.target = null`, `panel-motion-controller.ts`) for the length of any commit and reattaches them in a microtask.
    - A transform traps the `--panel-inner-shadow` layer, so a moving container is lifted above its content. FlexLayout gives a maximised widget an inline `z-index: 10`, so the lift and the inner-light layer are `z-index: 11` (`flex-layout-theme.css`).
    - Off means off: `--motion-layout` is `0ms` under reduced motion, and a layout change then costs one style read.
- The FlexLayout model is changed in place, never replaced: add widgets and lock/unlock through FlexLayout actions on the live model (`addTabsToModel` in `live-placement.ts`, `Actions.updateModelAttributes`), never `Model.fromJson` over an edited `toJson()`. A new model starts unmeasured and renders no tab content for one render, which remounts every widget (every WebRTC viewer renegotiated when any widget was added). `placeNewTabs` and `planNewTab` share `decidePlacement` (`widget-placement.ts`). `live-placement.test.ts` pins node identity across an add (`toBe`). Verify in a browser by counting `RTCPeerConnection` closes across an add.
- Workspaces autosave only after a load that succeeded: `WorkspaceAutosave` (`apps/web/components/advanced/misc/workspace-autosave.tsx`) calls the shell's own `save()` after `WORKSPACE_AUTOSAVE_MS` of quiet. It is gated on the page's own load result (`enabled`), not on the shell being initialised: `useDashboardPersistence` sets `initialized` even when the load failed, and an ungated autosave would overwrite the stored workspace with an empty dashboard. The timer is keyed on the state atoms, not on `hasChanged` alone, so a burst is one write and a failed save retries on the next edit. A widget writes its own settings only from an operator action, never on a timer or per message, because that write is saved through this path.
- One named default per persisted choice: the fallback layout engine is `DEFAULT_DASHBOARD_TYPE` (`packages/ormi-core/src/dashboard/types.ts`), and every fallback site resolves through `resolveDashboardType` or `getDashboardTypeMeta`, never a literal `"GRID"` / `"FLEX"`. The resolver substitutes only for a missing or empty value and returns an unknown id untouched (engines come from the plugin registry). Import it from `@workspace/ormi-core/dashboard/types` in server code, so the dashboard barrel and its stylesheet stay out of the server bundle. Existing rows keep their own value; the Prisma column default is only a backstop.
