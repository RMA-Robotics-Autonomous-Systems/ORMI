---
paths:
    - "plugins/**"
    - "packages/ormi-core/src/widgets/**"
    - "packages/ormi-core/src/forms/**"
    - "packages/ormi-core/src/datasources/**"
    - "packages/ormi-core/src/dashboard/shell/**"
    - "packages/ormi-core/src/renderers/**"
    - "packages/ui/src/combined/**"
---

# Widgets, definitions, controls and plugin pages

- Keep `TopicSelect` topics out of `schema.required`: a binding has no honest default and `WidgetCard` refuses to add while AJV reports errors. `apps/web/__tests__/definition-defaults.test.tsx` enforces the rest.
- Never bake live-state choices (configured datasources) into a schema `oneOf`/`enum` at registry time: `DashboardShell` resolves the registry before `GlobalDataSourcesProvider` exists, so the list is an empty snapshot. Use `datasourceSelectProperty` and its renderer, which reads the live list.
- Read registry filters in components through `usePluginFilter(hook, initial, watched)`, never `usePluginFiltersRevision` alone: under the compiler a memoised `applyFilter` returns its first result. A new hook read during the shell's render goes into `DASHBOARD_REGISTRY_FILTER_HOOKS`.
- `WidgetDefinition` / `DatasourceDefinition` objects are shared by every instance of the type. Never write instance settings onto `definition.data`; copy it (`buildWidgetTemplate`).
- Never wrap a config dialog's confirm button in `DialogClose`: Radix closes regardless of validation and the edit is lost silently. Close after `onValidate` and reset the form from props on every open.
- A control that publishes from a global key listener goes through `useDigitalTrigger` (`packages/ui/src/lib/input-guards.ts`), which refuses keys while the operator types. Nothing that reaches a robot may set `allowKeyboardWhileTyping`. Keyup is deliberately unguarded so a hold never strands a moving robot.
- Hold controls use `usePointerHold` (pointer capture), never mouse events: touchscreens fire `mousedown` and `mouseup` together, and a release outside the element never arrives. Verify with real touch input (CDP `Input.dispatchTouchEvent`).
- A plugin whose widgets only make sense on its own page registers them from that page (`addFilter` on `WIDGETS_LIST`, removed on unmount), not from the constructor, and holds `DashboardShell`'s `loading` until it is in place; a restored layout otherwise shows "widget not found" tiles.
- A widget factory called outside render (seeded by a plugin page) must be hook-free and carry `"use no memo"`. If it returns JSX the compiler adds `useMemoCache` and the page dies on "Invalid hook call". Dev only, first open only: verify on `next dev` with local storage cleared.
- Plugin pages (`plugins/ormi-c2-control/src/page/` is the reference):
    - Apply a complete `DashboardInterface` in `onLoad`; seeding with `addWidget` + `updateLayouts` after load races persistence.
    - Seed each panel from its definition's `data`, deep-copied, so schema defaults are not left `undefined`.
    - A wrong `layoutKey` raises no error; FlexLayout stacks every panel in one tab strip.
    - A page that seeds no datasource must re-add its panels past the datasource gate: `GlobalDataSourcesProvider` filters `WIDGETS_LIST` to `[]` while none is configured (`page-panels.ts`).
- Stored widget and datasource settings outlive the build that wrote them. Render the unsupported state with the settings kept, never crash or degrade silently. `findSettingsMismatches` stays shallow and conservative, since a false positive hides a working panel.
- "Not configured" is derived from data (`isDatasourceConfigured`), never by comparing a display label to a literal.
