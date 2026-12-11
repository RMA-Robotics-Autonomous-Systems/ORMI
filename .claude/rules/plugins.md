---
paths:
    - "plugins/**"
    - "packages/**"
---

# Plugin and widget patterns

Patterns 3, 4, 5, 8 and 10 of `AGENTS.md`, with examples.

### 3. Context Providers — `createSafeContext<T>(name)`

Use the `createSafeContext` factory (located at `packages/utils/src/create-safe-context.ts`) for all new contexts. Import it — do not reimplement it.

```typescript
import { createSafeContext } from "@workspace/utils";

const [DashboardProvider, useDashboard] =
	createSafeContext<DashboardState>("Dashboard");
```

Factory reference:

```typescript
// packages/utils/src/create-safe-context.ts
function createSafeContext<T>(name: string) {
	const Context = createContext<T | undefined>(undefined);
	const useCtx = () => {
		const ctx = useContext(Context);
		if (ctx === undefined)
			throw new Error(`use${name} must be within ${name}Provider`);
		return ctx;
	};
	return [Context.Provider, useCtx] as const;
}
```

- Default is always `undefined`.
- Hook always throws if used outside provider.
- Context name uses PascalCase: `DashboardContext`, `NavbarContext`.
- Split state + actions into two contexts only when the provider is complex (e.g., `DashboardProvider`).

### 4. Plugin Exports — Standard file naming

Standardize on `export.ts` for all definition exports.

```typescript
// export.ts — definitions
export const datasourceDefinition = { id, name, schema, data, Provider };
export const widgetDefinitions = [{ id, name, component, ... }];
export const rendererDefinitions = [{ tester, renderer }];

// index.ts — plugin class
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

- Use `export.ts` (or `export.tsx` if JSX needed) for datasource/widget/renderer definitions.
- Keep inline only for trivial 1-2 line callbacks.
- Constructor registers hooks via `this.addFilter()` / `this.addAction()`.
- Filter functions receive array, mutate it, return it.

### 5. Plugin Datasource Providers — Lifecycle components

Plugin datasource providers that pass `null`/empty context values should be plain lifecycle components, not context providers.

**Use a Context provider when:**

- The provider holds shared reactive state that children consume directly (e.g., connection status, client instance).

**Use a plain component when:**

- Data flows solely through `PluginsManager.addFilter/addAction` hooks.
- The context value is `null`, `{}`, or unused.

### 8. Widget Gating — the `WIDGET_LIST_WITH_DATASOURCE` hook

Core gates the widget list once: `GlobalDataSourcesProvider` registers a `WIDGETS_LIST` filter at `Number.MAX_SAFE_INTEGER` that returns no widgets while the dashboard has no datasource, and otherwise passes the list through `PluginsHooks.WIDGET_LIST_WITH_DATASOURCE` together with the configured `Datasource[]`. A plugin whose widgets only work with one of its datasource types registers a filter on that hook that removes them when no enabled datasource of that type is present.

```typescript
// plugins/<plugin>/src/index.ts
this.addFilter(PluginsHooks.WIDGET_LIST_WITH_DATASOURCE, {
	id: "my-plugin-widgets-with-datasource",
	priority: 12,
	filter: (widgets: WidgetDefinition[], datasources: Datasource[]) => {
		const present = datasources.some(
			(d) => d.datasource_id === "my-datasource" && d.settings.enable,
		);
		return present
			? widgets
			: widgets.filter((w) => !MY_DATASOURCE_WIDGETS.includes(w.id));
	},
});
```

- There is no shared gating utility: each plugin states its own requirement in its own filter (`plugins/ormi-rosbridge-suite/src/export.ts` `widgetFilters` is the reference).
- A plugin page that seeds no datasource re-asserts its own panels past the gate (property (5) of the plugin-page rule).

### 10. Widget `Component` — Stable module-level reference

A `WidgetDefinition.Component` must be a **stable, module-level function reference**. The dashboard re-invokes every widget definition factory on each render (intentionally not memoized, since factories may call hooks), and the widget host uses `definition.Component` **directly as the React component type**. An inline arrow in the factory's return produces a new component identity on every render, so React remounts the widget — resetting state, re-running effects, and tearing down any connections/timers it holds.

```typescript
// ✅ Correct — hoisted component, identity stable across factory calls
const MyWidget: React.FC<MyWidgetProps> = (props) => {
	/* ... */
};

export function MyWidgetDefinition(): WidgetDefinition<MyWidgetProps> {
	return {
		id: "my-widget",
		/* ...schema, uischema, data... */
		Component: MyWidget,
	};
}
```

```typescript
// ❌ Wrong — new function identity every render → remounts the widget
Component: (data: MyWidgetProps) => <MyWidget {...data} />;
```

- If props need remapping, do it inside the hoisted component or a module-scope wrapper — never an inline arrow in the factory.
- Rule of thumb: nothing inside a definition factory's `return { … }` may create a new function/component identity per call.
