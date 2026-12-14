---
paths:
    - "packages/ormi-core/src/dashboard/**"
    - "apps/web/components/advanced/**"
    - "apps/web/app/(home)/dashboard/**"
    - "apps/web/app/api/workspaces/**"
    - "plugins/**/page/**"
---

# Dashboard shell, FlexLayout and persistence

- Panel motion is FLIP on the real panels, never the View Transitions API (a snapshot would freeze every canvas and live value). Animate only `transform` / `opacity` / `clip-path`, and FlexLayout must never measure a moving element; read `packages/ormi-core/src/dashboard/components/flex-layout/panel-motion*.ts` before changing it.
- The FlexLayout model is changed in place, never replaced (`addTabsToModel` in `live-placement.ts`, `Actions.updateModelAttributes`), never `Model.fromJson` over an edited `toJson()`: a new model renders no tab content for one render, which remounts every widget (WebRTC viewers renegotiate).
- Workspaces autosave only after a load that succeeded (`WorkspaceAutosave`, gated on the page's own load result): `useDashboardPersistence` sets `initialized` even when the load failed, and an ungated autosave overwrites the stored workspace with an empty dashboard. A widget writes its own settings only from an operator action, never on a timer or per message, because that write is saved through this path.
- The fallback layout engine is `DEFAULT_DASHBOARD_TYPE`; resolve through `resolveDashboardType` / `getDashboardTypeMeta`, never a literal `"GRID"` / `"FLEX"`. Import it from `@workspace/ormi-core/dashboard/types` in server code to keep the dashboard barrel out of the server bundle.
