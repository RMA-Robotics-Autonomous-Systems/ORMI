---
paths:
    - "plugins/**"
    - "packages/**"
---

# Plugin and widget patterns

Patterns 3, 4, 5, 8 and 10 of `AGENTS.md`, with examples.

### 3. Contexts: `createSafeContext<T>(name)`

Import `createSafeContext` from `@workspace/utils` (`packages/utils/src/create-safe-context.ts`); never reimplement it. It returns `[Provider, useCtx, useCtxOptional]`: the default is `undefined`, `useCtx` throws outside the provider, and `useCtxOptional` returns `undefined` for the rare surface where the provider is deliberately absent (a plugin page that assembles its own shell).

```typescript
import { createSafeContext } from "@workspace/utils";

const [DashboardProvider, useDashboard] =
	createSafeContext<DashboardState>("Dashboard");
```

Name contexts in PascalCase. Split state and actions into two contexts only when the provider is complex.

### 4. Plugin exports: `export.ts`

Definitions (datasources, widgets, renderers) live in `export.ts` (`export.tsx` with JSX); the `Plugin` subclass in `index.ts` registers them in its constructor with `this.addFilter()` / `this.addAction()`. A filter receives the list, mutates it and returns it. Reference: `plugins/ormi-rosbridge-suite/src/index.ts`.

```typescript
export default class MyPlugin extends Plugin {
	constructor() {
		super();
		this.name = "my-plugin";

		this.addFilter(PluginsHooks.DATASOURCES_LIST, {
			id: "my-plugin-datasource",
			priority: 10,
			filter: (datasources) => {
				datasources.push(datasourceDefinition);
				return datasources;
			},
		});
	}
}
```

### 5. Datasource providers: lifecycle components

A datasource provider whose context value would be `null`, `{}` or unused is a plain lifecycle component, not a context provider. Use a context provider only when children consume shared reactive state (connection status, a client instance).

### 8. Widget gating: `WIDGET_LIST_WITH_DATASOURCE`

`GlobalDataSourcesProvider` (`packages/ormi-core/src/datasources/components/global-datasource-provider.tsx`) registers a `WIDGETS_LIST` filter at `Number.MAX_SAFE_INTEGER` that returns no widgets while the dashboard has no datasource, and otherwise runs the list through `PluginsHooks.WIDGET_LIST_WITH_DATASOURCE` with the configured `Datasource[]`. A plugin whose widgets need its own datasource type removes them in a filter on that hook when no enabled datasource of that type exists. There is no shared utility: each plugin states its own requirement (reference: `widgetFilters` in `plugins/ormi-rosbridge-suite/src/export.ts`, registered at priority 12 in its `index.ts`).

```typescript
filter: (widgets: WidgetDefinition[], datasources: Datasource[]) => {
	const present = datasources.some(
		(d) => d.datasource_id === "my-datasource" && d.settings.enable,
	);
	return present
		? widgets
		: widgets.filter((w) => !MY_DATASOURCE_WIDGETS.includes(w.id));
},
```

A plugin page that seeds no datasource re-asserts its own panels past this gate: see the plugin-page rule in `widgets.md`.

### 10. Widget `Component`: stable module-level reference

`WidgetDefinition.Component` must be a module-level function. The dashboard re-invokes every definition factory on each render and uses `definition.Component` directly as the component type, so an inline arrow in the factory's return is a new type each render and remounts the widget (state, effects, connections and timers are lost). Nothing inside a factory's `return { ... }` may create a new function identity per call; remap props inside a hoisted component.

```typescript
const MyWidget: React.FC<MyWidgetProps> = (props) => {
	/* ... */
};

export function MyWidgetDefinition(): WidgetDefinition<MyWidgetProps> {
	return { id: "my-widget", /* schema, uischema, data */ Component: MyWidget };
}

// Wrong: new identity every render
Component: (data: MyWidgetProps) => <MyWidget {...data} />;
```
