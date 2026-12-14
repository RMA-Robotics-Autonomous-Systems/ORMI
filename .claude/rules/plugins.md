---
paths:
    - "plugins/**"
    - "packages/**"
---

# Plugin and widget patterns

Patterns 3, 4, 5 and 8 of `AGENTS.md` follow `plugins/ormi-rosbridge-suite/src/index.ts` and `export.ts`.

- `WidgetDefinition.Component` is a module-level function. The dashboard re-invokes every definition factory per render and uses `Component` as the component type, so an inline arrow in the factory remounts the widget and loses its state and connections.
- `GlobalDataSourcesProvider` returns no widgets while the dashboard has no datasource; a plugin whose widgets need its own datasource type removes them in a `WIDGET_LIST_WITH_DATASOURCE` filter when no enabled datasource of that type exists (`widgetFilters` in rosbridge-suite). A plugin page that seeds no datasource follows the plugin-page rule in `widgets.md`.
