# Widgets, Renderers, Transforms & Templates

> Internal source-of-truth knowledge base for the widget/renderer/transform/
> template layer. When it disagrees with code, this file wins — update it and the
> LikeC4 model in lockstep on structural changes.

## Widgets

A widget is a React component plus a JSON-Schema-driven config surface.

### Widget definition contract

| Field                     | Purpose                                                           |
| ------------------------- | ----------------------------------------------------------------- |
| `id`                      | Unique widget id                                                  |
| `name`, `description`     | Display metadata (picker)                                         |
| `Component`               | Typed React component receiving resolved settings as props        |
| `schema`                  | JSON Schema for settings validation                               |
| `uischema`                | JSON Forms layout for the settings UI                             |
| `data`                    | Default/initial settings (partial)                                |
| `titleProp` (opt)         | Settings property used as the widget title                        |
| `extensibilityHook` (opt) | Post-registration mutation of the definition via `pluginsManager` |

```typescript
// Stable, module-level component — referenced by the definition below.
const MyWidget = ({ title }: { title: string }) => <div>{title}</div>;

export function MyWidgetDefinition(): WidgetDefinition<{ title: string }> {
	return {
		id: "my-widget",
		name: "My Widget",
		titleProp: "title",
		schema: { type: "object", properties: { title: { type: "string" } } },
		uischema: { type: "VerticalLayout", elements: [{ scope: "#/properties/title" }] },
		data: { title: "Default" },
		Component: MyWidget,
	};
}
```

> **Pattern 10 — `Component` must be a stable, module-level reference.** The
> dashboard re-invokes every widget definition factory on each render (factories
> may call hooks, so they are intentionally not memoized) and uses
> `definition.Component` directly as the component type. An inline arrow in the
> factory's `return` produces a new component identity each render → React
> remounts the widget, resetting state, re-running effects, tearing down
> connections/timers. Remap props inside the hoisted component or a module-scope
> wrapper — never an inline arrow.

> **A registry definition is shared, so consumers only ever read it.** One
> `WidgetDefinition` backs every widget of its type; writing instance settings
> back onto it (`definition.data = props.data`, as the "save as template" button
> used to do) hands one operator's configuration to every widget of that type
> added afterwards, in the same session, with nothing to show where it came
> from. Build a new payload instead and copy the settings — see
> `buildWidgetTemplate` (`ormi-core/templates/build-widget-template.ts`), which
> also keeps the template from aliasing the live widget's settings object.

### Special JSON Forms UI elements

| Element       | Purpose                            | Usage                                                                                                          |
| ------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `TopicSelect` | Select a topic with type filtering | `{ type: "TopicSelect", scope: "#/properties/topic", options: { dataRequirements: { accepts: ["number"] } } }` |
| `FrameSelect` | Select a coordinate frame          | `{ type: "FrameSelect", scope: "#/properties/frameId" }`                                                       |

`dataRequirements.accepts` is how a widget declares which webapp types it can bind
to (there is no `supportedTypes` field).

#### Compatibility is not routing

`dataRequirements` answers one question — _may_ this slot take this topic? — and
drives the configuration dialog, the topic pickers, auto-bind and
`isTopicCompatible`. It does **not** decide where a clicked topic goes.

Topic-first routing is **claimed, never inferred**. The plugin that ships a
widget registers a `TopicClaim` on `PluginsHooks.TOPIC_ROUTING_CLAIMS` naming the
topic type (webapp name or raw schema name), the widget id, the `TopicSelect`
slot (`"topic"`, or `"topics[].topic"` for an array-backed one) and a role:
`default` (opened on a click), `alternative` (offered, never automatic),
`command` (publishes to the topic) or `fallback` (a raw viewer, offered for any
type, last). `resolveTopicRoute` reads nothing else; a type nothing claims gives
an explicit "no widget claims this type".

It used to infer the mapping by walking every `accepts` list and running a ladder
(sole candidate, narrowest list, sole array-backed), so the mapping fell out of
declaration order and list lengths — `Image` routed correctly only because a
competing widget's list held two misspelled raw names that inflated its apparent
specificity. Widening an `accepts` list is therefore now a local change: it makes
the widget selectable for one more type in the pickers and moves no mapping.

Claims are validated against the live registry and **dropped with a warning**
when they name a missing widget, a missing slot, a publish slot without
`role: "command"`, or a `role: "secondary"` slot. `isTopicReachable` — the count
the topics panel footer shows — is simply "some plugin claims this widget".

#### Auto-binding an unambiguous slot

Both pickers bind themselves when there is only one answer, so the common case —
one robot, one matching topic — costs no modal trip.

- **`TopicSelect`** binds when exactly one available topic is a **direct type
  match** (`topic.type ∈ accepts`, or `topic.rawType ∈ acceptsRaw`). Direct match
  only: `analyzeTopicCompatibility` also reports `isCompatible: true` for
  **property** matches (an `Odometry` satisfies a number slot through
  `pose.pose.position.x`), and binding one of those unattended would plot a
  number that is plausible and wrong — the one failure mode nobody catches. A
  property match is still offered in the dialog, it is just never chosen for the
  operator. Two distinct direct matches (the same message type on two robots)
  are ambiguous and bind nothing. A slot declaring `direction: "publish"` never
  auto-binds (it would wire a topic into something that commands a robot); the
  picker offers its sole candidate as a one-click row.
- **`FrameSelect`** waits for the transform tree to **settle** (~1.5 s with an
  unchanged frame list) before deciding. A TF tree fills in edge by edge, so the
  first non-empty list routinely holds one frame that is about to be joined by
  others; settling is what makes "exactly one frame" mean the tree has one
  rather than has one _so far_.

Two mechanics follow from how each list is obtained. `AVAILABLE_TOPICS` is a
**pull filter with no change notification**, so `TopicSelect` polls it (1.5 s,
capped attempts) and the first non-empty list decides; the frame list is a
reactive store, so `FrameSelect` keys its settle timer on the frame list's
content instead. Either way **the decision is taken once and never revisited** —
a topic or frame appearing later must not re-bind under an operator who is
already reading the widget. The operator can always change the value.

Pure decision logic (`findSoleDirectMatch`, `deriveTopicBufferSize`,
`buildSelectedTopic`) lives in
`ormi-core/renderers/topic-selection/topic-auto-select.ts`, apart from the React
control, because a silently wrong answer from either question is invisible in the
running dashboard.

### Per-widget error boundary

The dashboard host wraps every widget body in its own error boundary. A widget
that throws (render or lifecycle) shows a localized fallback with a manual
**Retry** — it does not crash the rest of the dashboard. The boundary resets when
the widget id changes, so a transient throw (e.g. data briefly absent before a
datasource is ready) clears once inputs change. You don't add the boundary.

### Datasource health & offline gating

Widgets mount **before** their datasources connect, so a data-display widget must
say something useful while its datasource is `connecting`/`offline` instead of
rendering a misleading empty/zero value. `useLocalDataSource()` exposes:

- `health` — aggregate worst-case across the provider's topics
  (`offline` if any topic is offline, else `connecting` if any is connecting,
  else `online`).
- `getTopicHealth(topic)` — health of a single topic's datasource.

Health ∈ `connecting | online | offline`.

**Standard pattern:** single-topic value/status display widgets wrap their body in
`<DatasourceGate>` (`@workspace/ui/components/datasource-gate`), which renders the
body only while `online` and otherwise shows a clear offline/connecting card.

```typescript
<DatasourceGate health={health} title={props.topic.source.title}>
	{/* body — only rendered while online */}
</DatasourceGate>
```

**Do NOT blank the whole widget when:**

- **Multi-topic** widgets — degrade per series via `getTopicHealth(topic)`, not on
  the aggregate `health`.
- **Control/publisher** and **history/last-known-value** widgets — keep showing
  buffered data / stay interactive.

### Control widgets: a bound key is not always a command

Control widgets (`btn`, `toggle`, `cycle`, the cmd_vel keyboard/joystick panels,
the Tello command panel) bind a single character and listen on `window`. Without
a guard, that character typed into the widget search box, a JSON-Forms config
field or a workspace name reaches the robot — every `cmd_vel` and Tello control
published on a raw global keydown.

`useDigitalTrigger` (`@workspace/ui`) therefore applies a **default-on** guard:
a bound key is ignored while the operator is typing in an editable element
(`input`/`textarea`/`select`/`contenteditable`, resolved through
`event.composedPath()` so a shadow-root field is not missed) or while a Radix
dialog/alert-dialog is open. The predicates are pure and live on their own in
`packages/ui/src/lib/input-guards.ts`, so they are unit-testable without a DOM
and fail **open on a missing DOM** — they never manufacture a block where there
is no document to inspect.

Three properties are load-bearing:

- **Opt-out, not opt-in.** `allowKeyboardWhileTyping` exists for bindings that
  genuinely must fire inside a field (a binding picker); anything reaching a
  robot leaves it `false`. A widget author who forgets the guard gets the safe
  behaviour.
- **`shouldHandleKeyboardEvent` can only narrow.** It runs after the guard and
  can reject a press the guard accepted — never re-admit one it rejected.
- **Release is symmetric by state, not by predicate.** A keyup deactivates only a
  press the keydown path actually started. Re-testing the guard on release would
  strand a control active — focus can move into a text field while a key is
  held, and a suppressed release leaves the robot moving.

### Widget picker

The floating "+" picker groups widgets by the contributing plugin. Attribution is
automatic (provenance-based): each plugin's `WIDGETS_LIST` filters run in
isolation and the resulting widgets are attributed to that plugin — no field is
added to `WidgetDefinition`. Widgets natural-sort within a group ("Camera 2"
before "Camera 10"); a search box filters by name/description, hiding empty groups.

---

## Renderers

Renderers draw widget/datasource **configuration controls**. ORMI defines no
renderer type of its own — a renderer is a standard JSON Forms
`JsonFormsRendererRegistryEntry`: a `{ tester, renderer }` pair where the `tester`
decides by **rank** whether the `renderer` handles a given control.

Each form composes several renderer sets and lets JSON Forms pick the
highest-ranked match per control, in order:

1. `materialRenderers` / `shadcnRenderer` — base controls (`@workspace/ormi-jsonforms`)
2. `coreRenderer` — ORMI built-in controls (`@workspace/ormi-core/renderers`)
3. anything plugins add via the `JSON_FORMS_RENDERER` hook

Built-in core renderers are the topic, frame and datasource pickers:

```typescript
export const coreRenderer: JsonFormsRendererRegistryEntry[] = [
	{ tester: topicSelectTester, renderer: TopicSelectRenderer },
	{ tester: frameSelectTester, renderer: FrameSelectRenderer },
	{ tester: datasourceSelectTester, renderer: DatasourceSelectRenderer },
];
```

The datasource picker handles any control whose schema carries the
`datasourceSelect` marker (`datasourceSelectProperty`, `@workspace/utils`), at
any depth. It reads the configured datasources from `datasourcesAtom`
(`appStore`) **when the dialog renders** and stores the instance id; an id that
no longer resolves stays selected as "Missing datasource (<id>)". It replaced
`createDatasourceSelectHook`, which baked a `oneOf` into the schema from an
`extensibilityHook`: that runs during `DashboardShell`'s render, before its
child `GlobalDataSourcesProvider` has registered `AVAILABLE_DATASOURCES`, so
the list was always empty and every pick-list fell back to free text.

Plugins register extra `{ tester, renderer }` entries on `JSON_FORMS_RENDERER`.
Selection is by tester rank — there is **no** `options.renderer` string id and no
`RENDERERS_LIST` hook. Real example:
`plugins/ormi-foxglove/` → `url-with-button-renderer.tsx`.

### Config dialogs commit only valid input

`WidgetCard` and `DatasourceCard` render the JSON Forms config surface in a
dialog. The confirm button **does not close the dialog when AJV reports errors**:
it keeps the dialog open and raises one notice naming the offending fields.
Previously the trigger was a `DialogClose`, so an invalid confirm toasted and
closed anyway — dropping the edit with no way back to it.

The notice is built by `ormi-core/forms/config-errors.ts`, which splits errors by
whether the operator can already see them: a field that carries its own inline
error contributes only its **label**, and only errors that resolve to no field
(and would therefore appear nowhere) contribute their message. `required` errors
are reported by AJV on the parent object, so the missing property name is what
names the field.

Two supporting rules: reopening the dialog reloads the persisted settings, so an
abandoned edit is not the starting point of the next one; and the dialog seeds
its state from `props.data ?? definition.data` at mount rather than through a
mount-only effect.

This is why definitions must be **valid on open** (see `AGENTS.md`): the card
feeds `schema` + `data` straight into JsonForms/AJV, so a `schema.required`
property with neither a value in `data` nor a `default` now makes the dialog
un-confirmable before the operator has touched anything.

---

## Transforms & Coordinates

ORMI maintains a TF-style tree of coordinate frames so multi-sensor data can be
related spatially (sensor → body → world, GPS → local, …). Datasources feed
transforms into a shared store; widgets read via hooks. There is **no**
`useTransforms()` hook and **no** "transform datasource".

### Authoritative state: a flat edge table

The authoritative state is a **flat edge table** — `TransformTable`, a
`Map<childFrameId, TransformEdge>`. Each incoming transform is an **O(1) upsert**
keyed by child frame, so re-parenting just works and repeated `/tf_static`
delivery is idempotent. World poses, chains, and diagnostics are **derived from
the table at read time** — there is no stored tree.

**Reactivity:** a monotonic version counter drives updates so a high-rate stream
doesn't force a render per message. Bumps are **leading-edge synchronous +
trailing-coalesced**: the first change after a quiet period commits immediately
(no timer — a dropped/starved callback can't strand consumers on a stale
snapshot); rapid follow-ups within ~16ms coalesce into a single trailing
`setTimeout` bump (~60Hz cap). A watchdog in `processTFMessage` force-commits any
trailing bump overstaying ~100ms. (A pure-deferred rAF/timer design hung every
notification on one one-shot callback and froze the TF UI in production — do not
regress to it.)

**Virtual roots:** frames only ever referenced as a parent (e.g. a fixed `map`
root never itself published as a child) are **not** materialized as phantom
identity nodes; chain resolution treats an unobserved parent as an identity
virtual root at query time. For display, `selectWorldFrames` emits each such root
as a real `WorldFrame` at the origin flagged `inferred: true` (rendered
distinctly, e.g. wireframe); real edges are never `inferred`.

**Source namespacing:** table keys are `${datasourceId}::${rawFrameId}`, so two
datasources publishing the same bare names (two robots each with
`map`/`odom`/`base_link`) stay in independent trees. The bare name is kept on
`rawFrameId`; legacy **bare** references (`targetFrame: "base_link"`, a layer's
`referenceFrameId`) auto-resolve to the uniquely-matching namespaced frame — a
bare name matching >1 source is ambiguous and must be qualified. Helpers:
`namespaceFrame`, `frameRawName`, `frameSource`.

### Reading transforms (`@workspace/ormi-core/transforms`)

- `useTransformEdges(source?)` → live `TransformEdge[]` (optionally per source)
- `useTransformTable()` → `Map` snapshot for chain/geometry resolution
- `useTransformFrameCount()` → number of edges
- `useWorldFrames`, `useWorldPose`, `useFrameDiagnostics` → derived world geometry
  and per-frame diagnostics
- Non-React: `getTransformTable()` (read-only), `subscribeToTransforms(cb)`

### GPS conversion

- `useGPSOrigin(gpsTopic, getSource)` → `GeolocationPosition | null`
- `useTransformToGPS(fromFrame, gpsFrame, gpsOrigin)` → `{ transformPointToGPS,
hasTransform, transformError }`

### Types (`@workspace/ormi-core/types`)

```typescript
type CoordinateConvention = "ROS" | "THREE" | "ENU" | "NED" | "NWU" | "CUSTOM";

type Transform = {
	position: Vector4;
	rotation: Quaternion;
	convention?: CoordinateConvention;
};

type TransformEdge = {
	frameId: string; // table key (the child frame)
	rawFrameId: string; // frame id as published
	parentId: string;
	source: string; // datasource that published this edge
	transform: Transform; // child-in-parent, already in THREE convention
	stamp?: number; // header stamp (s), if provided
	receivedAt: number; // monotonic ms; drives staleness
	isStatic: boolean; // from /tf_static — never goes stale
	parentObserved: boolean; // was the parent itself seen as a child edge?
};

type TransformTable = Map<string, TransformEdge>;
```

### Population & cleanup

A datasource carrying TF subscribes to its transform topics through the shared
subscription registry (READY-waited, refcounted, reconnect-reflushed), converts
each transform to THREE convention at its boundary, and calls
`processTFMessage(datasourceId, message, { isStatic })`. Plugins can participate
via the `TRANSFORM_TREE` hook. Every edge is tagged with its `source`. The store
is the single app-wide Jotai `appStore` (see `../shared/coding-standards.md`).

**Cleanup is automatic and core-owned.** Datasource plugins do **not** clear their
own transforms on unmount (an unmount can't distinguish a genuine removal from a
transient remount). The core datasource provider calls
`reconcileTransformSources(liveSourceIds)` whenever the configured datasource set
changes: any source no longer in the dashboard is dropped **entirely, including
its `/tf_static` edges**, so a departed datasource takes its frames with it and
can't leak or collide with a later datasource reusing the same names. A
transiently disconnected but still-configured datasource keeps its frames —
staleness, not removal, reflects a dropped connection.
(`clearTransformsFromDatasource(id, { includeStatic })` is the low-level primitive.)

---

## Templates

A template saves **one** configured widget instance or **one** configured
datasource instance for reuse — it is **not** a whole-dashboard snapshot.

Types (`@workspace/ormi-core/templates`):

```typescript
type TemplateType = "widget" | "datasource";

interface BaseTemplate {
	name: string;
	public: boolean; // shared with everyone vs. private
	tags: string[];
	yours: boolean; // owned by the current user
	type: TemplateType;
}

interface WidgetTemplate extends BaseTemplate {
	type: "widget";
	widget: Widget;
}
interface DatasourceTemplate extends BaseTemplate {
	type: "datasource";
	datasource: Datasource;
}
type Template = WidgetTemplate | DatasourceTemplate;
```

`Widget`/`Datasource` are the runtime **instance** types — a placed widget
(`widget_id`, `box_id`, `title`, `settings`) or a configured datasource
(`datasource_id`, `title`, `settings`).

Templates are exposed through a React context. `useTemplates()` returns the
in-memory map plus mutators and typed selectors (`getWidgetTemplates`,
`addTemplate`, `removeTemplate`, …) and works only inside a `TemplatesProvider`.
The provider receives its persistence callbacks (`addTemplate`, `removeTemplate`,
`updateTemplate`, initial load) as props, so the same UI can be backed by
different stores. In the web app these are wired to `/api/templates` via the
server/data helpers; a localStorage-backed variant exists for offline use.

---

## Basemaps

Every map widget — `ormi-std-widgets`' Maps box and `ormi-c2-control`'s mission
map — picks its base layer from ONE shared catalogue,
`packages/utils/src/basemap-providers.ts`. `basemapOneOf()` turns that table into
the `mapUrl` dropdown in both widget schemas, so the two never drift.

### The raster / vector discriminator

`BasemapProvider` is a discriminated union on `kind`, and **an absent `kind`
means raster**. That is load-bearing, not shorthand: the ten pre-existing raster
rows carry no `kind` and were left byte-identical when vector support landed, so
every `mapUrl` already persisted on a deployed robot keeps taking the code path
it took before. `url` stays the identity field either way — it is what
`{ const: entry.url }` writes into the schema and what a widget config stores.

| kind                | `url` holds                   | rows                                                   |
| ------------------- | ----------------------------- | ------------------------------------------------------ |
| absent (⇒ `raster`) | an XYZ tile template          | Carto ×1, OpenStreetMap ×3, Stadia ×2, Esri ×2, BKG ×2 |
| `"vector"`          | an `ormi:vector/...` sentinel | OpenFreeMap Liberty, Positron, Dark                    |

Carto and Stadia additionally carry a `keyParam`; `applyBasemapKey` appends the
operator's key with the vendor's own parameter name. It is a no-op on every
other row, sentinels included.

### The sentinel format

A vector row's `url` is **not a URL to fetch**. It is an opaque sentinel:

```
ormi:vector/openfreemap-liberty
ormi:vector/openfreemap-positron
ormi:vector/openfreemap-dark
```

The non-HTTP scheme is deliberate. Anything that mistakes a sentinel for a tile
template or a style URL and hands it to `setStyle()` fails loudly, rather than
quietly loading the vendor's own style — which would render, look plausible, and
carry none of ORMI's anchor layers. `isVectorBasemap(url)` and
`vectorBasemapStyleId(url)` are the only sanctioned readers.

### Bundled styles, never fetched

The three vector styles are repo modules under
`packages/utils/src/basemap-styles/`, derived from OpenFreeMap's published
styles. They are bundled rather than fetched so `useMapStyle` stays synchronous
and C2's non-optional `StyleSpecification` return type holds. They are **not**
re-exported from `@workspace/utils`' barrel — the barrel reaches worker
entrypoints, and ~150 KB of style JSON has no business in a worker chunk.
Consumers import `@workspace/utils/basemap-style`.

Two rules the styles themselves encode:

- **The `openmaptiles` source keeps its TileJSON `url`, never an inline
  `tiles` array.** The concrete tile path behind
  `https://tiles.openfreemap.org/planet` is date-versioned and rotates on every
  weekly planet rebuild; an inlined path passes review and breaks in the field
  within a week. A unit test asserts `tiles` is absent.
- **Each style is exposed only through a factory returning a `structuredClone`
  of a frozen literal.** MapLibre consumes and normalises the object it is
  handed, so two map widgets on one dashboard sharing one is an intermittent,
  hard-to-reproduce bug.

Glyphs and sprites point at OpenFreeMap rather than being vendored — worldwide
Unicode coverage for the Noto fontstacks is 100–300 MB.

OpenFreeMap Liberty is the **default** in both widget schemas
(`DEFAULT_BASEMAP_URL`), and is C2's runtime fallback for a blank `mapUrl`. This
was a deliberate reversal of the shipped-as-opt-in position: OpenFreeMap states
it has no SLA, so accept that an outage leaves newly added widgets without a
basemap. Two things bound the blast radius — a persisted `mapUrl` is never
rewritten, so dashboards already in the field keep the raster basemap they were
saved with; and an operator recovers any affected widget from the dropdown.
Changing the default back, however, needs a redeploy.

### Zoom depth: the map's limit vs the source's

Both maps run to `MAP_MAX_ZOOM` (**24**, exported beside the catalogue), two
levels past MapLibre's own default of 22. That is a deliberate over-reach: at 24
and 50°N one CSS pixel is roughly 3 mm, and no basemap in the catalogue
publishes anything like that depth. It works because MapLibre **overzooms** —
it keeps stretching the deepest tile a source actually published, while every
layer ORMI draws on top (GeoJSON tracks, markers, mission geometry, the
graticule) is re-rasterised at the real zoom and stays sharp. The basemap goes
soft; the robot data does not.

Three numbers are involved and only two of them are limits:

| where                             | what it means                                             |
| --------------------------------- | --------------------------------------------------------- |
| `<MapLibreMap maxZoom>`           | how far the operator may zoom — `MAP_MAX_ZOOM`            |
| `sources["raster-tiles"].maxzoom` | how deep the vendor publishes — stop requesting past this |
| `layers["simple-tiles"].maxzoom`  | **hides** the layer at and above this — never set it      |

The source value is `RasterBasemapProvider.maxSourceZoom`, **required** on every
raster row and resolved through `basemapMaxSourceZoom(url)`. Undeclared, the
style spec defaults a raster source to 22, so MapLibre requests `{z}` values the
vendor never generated — OpenStreetMap stops at 19, OpenTopoMap at 17, Esri at
19 — they 404, and the basemap goes **blank** on the way in rather than
stretching. A url the catalogue does not carry (an operator's own tile server)
declares nothing: it may well go deeper than anything vendored here, and
capping it would be a guess.

The third row is the trap. A layer `maxzoom` is not a cap but a _hide_, and the
`maxzoom: 22` that used to sit on `simple-tiles` in **both** style builders is
what made every raster basemap vanish past z22 — read by operators as "the map
has a zoom limit". Both builders assert its absence
(`use-map-style.test.ts`, `hooks/__tests__/useMapStyle.test.ts`): they are
separate code with one contract, so the invariant is stated twice on purpose.

### Corner chrome: `MapChrome` (north + scale), not MapLibre's controls

Both maps render `MapChrome` unconditionally (`@workspace/utils/map-chrome`):
a north indicator and a metric scale bar, in **one** positioned cluster at the
bottom-right.

Each answers a question the map stopped answering for itself:

- **Scale.** Past a basemap's own tile depth its detail no longer indicates
  distance — a stretched z19 tile looks the same at z20 and at z24. The bar
  carries the rounded ground distance, the exact metres-per-pixel and the
  current zoom: how far is that on screen, how much finer can this get, and
  where am I relative to the basemap's own depth.
- **North.** Both maps enable MapLibre's default `dragRotate`, so a right-drag
  or a two-finger twist rotates the view. Nothing on screen said so and nothing
  offered the way back; an operator who rotated by accident had to rotate back
  by hand, against a basemap whose labels stay upright and give no cue.

Four properties, each of them the difference between this and a worse version.

**One cluster, not N absolutely-positioned siblings.** This had already bitten:
the standard map draws `UnconfiguredEntriesNotice` at `bottom-2 left-2`, and a
scale bar placed there independently sat straight on top of it. One cluster is
one placement decision, and a third indicator later inherits it rather than
guessing a corner and a magic offset. Bottom-right is the free corner on both
maps — C2's two panels and the standard map's topics overlay own the top ones.

**Always on screen, never only-when-rotated.** An indicator that appears on a
state change is one the operator has not learnt the position of, so at the
moment they need it they are hunting for something that was not there a second
ago. Facing north it is a quiet confirmation in muted grey reading "N";
rotated, it takes the accent colour and states the heading in figures — an
arrow gives a direction, only a number gives a bearing. The needle tilts with
pitch the way MapLibre's compass does, because a flat needle over a pitched map
claims a plan view the map is not showing.

**Reset is bearing-only.** `resetNorth`, never `resetNorthPitch`: the standard
map _opens_ at `pitch: 45`, so flattening it would undo the widget's own
default view in answer to a request about rotation.

**One subscription for the cluster.** `move` covers pan, zoom, rotate and pitch,
so a second listener would only duplicate work. It is read through
`useSyncExternalStore` (external mutable state, React Compiler) over a snapshot
quantised before it becomes state — three significant digits on the resolution,
one decimal on the angles — because MapLibre fires `move` once per animation
frame and latitude alone changes the resolution continuously during a pan.

Neither half is MapLibre's built-in control, for two separate reasons.
`maplibre-gl.css` styles `.maplibregl-ctrl-group` with a hardcoded white
background, so `ScaleControl` and `NavigationControl` both render as a white box
on ORMI's dark theme. And the stock scale bar rounds through
`pow10 = 10 ** (String(Math.floor(d)).length - 1)`, which evaluates to `1` for
every distance below 10 m and therefore cannot produce a bar under one metre:
asked for 0.8 m it reports "1 m" and draws the bar 25% too long. Below roughly
z20 that never comes up; at `MAP_MAX_ZOOM` it is the only range the operator is
in, and a scale bar that is quietly wrong is worse than none — it is the thing
being trusted to read a distance off.

The arithmetic is pure and unit-tested, in `map-scale.ts` (a 1/2/3/5-per-decade
ladder, always rounding **down** so the label is exact rather than approximate)
and `map-orientation.ts` (rounding before folding, so 359.6° reads `000°` and
never `360°`). The component is kept **out** of the `@workspace/utils` barrel
and given its own subpath, for the same reason the bundled styles are: it
imports `react-map-gl` at runtime and the barrel is reachable from worker
entrypoints.

Standing limit, deliberately not papered over: on a pitched map a single scale
bar is exact only along the centre line, which is where it samples. MapLibre's
own control has the same limit.

### Layer stack order (the anchor contract)

Each bundled style carries four no-op anchor layers over an empty GeoJSON source
(`ormi-anchor`), at documented seams. Bottom to top:

| anchor                  | sits                                             | who inserts there                   |
| ----------------------- | ------------------------------------------------ | ----------------------------------- |
| `ormi-anchor-imagery`   | above the background, below the basemap geometry | full-coverage imagery               |
| `ormi-anchor-overlay`   | above all geometry, below the label stack        | map-server raster layers, radar     |
| `ormi-anchor-graticule` | directly above `overlay`                         | the coordinate grid                 |
| `ormi-anchor-top`       | last layer of the style                          | anything that must clear the labels |

Helpers live in `packages/utils/src/style-layers.ts` (`ORMI_STYLE_ANCHORS`,
`insertLayersAt`, `resolveAnchor`) and are barrel-safe.

### Raster overlays: the user's map-server registry

A map widget never owns a raster list. Every GeoServer layer, TiTiler COG, WMS
layer or XYZ template an operator sees on a map comes from **their own
map-server registry**: servers registered once on Settings > Map servers, kept
as per-user `MapServer` rows, and switched on per map from that map's
configuration dialog. The std map's `customLayers` and C2's `overlays` (the
`MAP_OVERLAYS` `oneOf`) were removed outright; their four public XYZ overlays
became the `xyz` adapter's "Public overlays" preset. Contract and rules:
`apps/web/content/docs/Map-Layers.md`; the rule itself is in `AGENTS.md`.

| piece                            | where                                                       | role                                                                                                |
| -------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| model, `serverKey`, auth         | `packages/ormi-core/src/map-layers/` → `…/map-layers/model` | pure; the API routes and adapters import only this subpath                                          |
| `mapServersAtom` + provider      | `…/map-layers`                                              | `unavailable` / `waiting` / `settled` / `failed` on `appStore`, loaded once by `MapServersProvider` |
| `mapLayersProperty` + renderer   | `…/map-layers`, `renderers/map-layers-select-renderer.tsx`  | `mapLayersSelect` keyword, list read at render from the atom, one group per server                  |
| `useMapRasterLayers` and friends | `…/map-layers/map` (react-map-gl runtime)                   | resolve refs, scoped `transformRequest`, declarative layers, centre-on-layer overlay                |
| adapters                         | `plugins/ormi-map-servers` on `MAP_LAYER_PROVIDERS`         | `geoserver`, `ogc-wms`, `titiler`, `xyz`                                                            |

What a map stores is `mapLayers: MapLayerRef[]` (`{ serverKey, layerId,
enabled, opacity }`), `[]` in `data` and never required. Every ref resolves to
exactly one state (`ok`, `missing-server`, `missing-layer`,
`adapter-unavailable`, `not-web-mercator`); only enabled `ok` refs draw, and
the dialog names the rest in the unsupported vocabulary until the operator
removes them. Draw order is the registry's (server position, then catalogue
position), never click order.

How each map wires it:

| map            | `beforeIds`                     | centre-on-layer                                                                  |
| -------------- | ------------------------------- | -------------------------------------------------------------------------------- |
| std map        | `[overlay, GRID_LAYER_ID]`      | `MapLayersOverlay` in its control panel                                          |
| C2 mission map | `[overlay, "c2-features-fill"]` | a section of its in-map panel, above the live layers (RainViewer, planner graph) |

The layers are `<Source>`/`<Layer>` children chained under the first `beforeIds` candidate the live map contains, never
part of the style object: switching one does not rebuild the style, which on
the C2 map is what keeps terra-draw's `td-*` layers alive (see the next
section for why a style rebuild deletes them). Each source carries the layer's
`bounds`, which matters here more than anywhere: the aidedex layers are 100 to
200 m wide, so without bounds MapLibre requests world-wide tiles, and without
the centre button an operator cannot find them below about z15. `maxzoom` is
clamped to `MAP_MAX_ZOOM` on the source and never set on the layer.

Header and basic auth ride the hook's `transformRequest`, which is
identity-stable (react-map-gl hands it to MapLibre once, at construction) and
reads its per-server rules at call time; it attaches headers only to URLs
under a registered server's `origin + pathname`, so a credential never reaches
the basemap vendor. Tile errors are counted per source: three in a row mark a
layer "Not responding" on its dialog row for the session; the map draws
nothing extra.

### 3D buildings: the basemap answers it when it can

`building-3d` ships with `visibility: "none"` in all three vector styles, under
the id exported as `ORMI_BUILDINGS_3D_LAYER` (same module as the anchors — it is
a property of the bundled styles, so both map widgets read one constant rather
than repeating the literal; a rename upstream is caught by
`basemap-styles.test.ts`, which looks it up through the constant, not by the type
system). A 3D toggle shows it, which is why a vector basemap needs no MapTiler
key and no fetch: the geometry is already on the wire, the heights are the real
`render_height` / `render_min_height` per building, and it follows the operator
as they pan. The layer is `minzoom: 14`, so a toggle reachable below z14 names
the floor rather than appearing to do nothing.

Because it is free there, the C2 map's toggle **defaults on for a vector
basemap** and off for raster, where enabling it means an Overpass fetch that
nothing asked for. The default is derived from the basemap rather than seeded
into state, with only the operator's explicit choice stored — so switching
basemap moves the default too, until they say otherwise.

**Flip it in place, not by rewriting the style.** A style object that changes
with the toggle makes react-map-gl call `setStyle(next, {diff: true})`, and
MapLibre's diff removes every source and layer added imperatively rather than
declared in the spec. react-map-gl's own `<Source>`/`<Layer>` children re-add
themselves; terra-draw does not — it registers `td-*` once and listens for no
style event — so the C2 map's authoring tool would vanish on a 3D toggle and its
next `setData` would throw. `setLayerVisibility` (`style-layers.ts`) does the
flip on the live map, re-applied on `styledata` because a basemap swap reinstates
the layer as shipped. The std map has no imperative layers and flips inside its
style. Corollary: changing the basemap on the C2 map still drops the draw layers
(pre-existing — terra-draw is never re-registered), which is a reason not to add
further style-rebuilding toggles there.

A raster basemap carries no vector geometry, so the same operator toggle has to
be served differently, and the two paths are mutually exclusive — running both
extrudes the same city twice, in two heights and two greys:

| widget                     | vector basemap      | raster basemap                                              |
| -------------------------- | ------------------- | ----------------------------------------------------------- |
| std map (`map-box-viewer`) | flips `building-3d` | a MapTiler vector source + its own `3d-buildings` layer     |
| C2 mission map             | flips `building-3d` | Overpass footprints → `fill-extrusion` (`Buildings3DLayer`) |

On the C2 map the raster path is one Overpass fetch scoped to the picked geofence
or the view at toggle time, so it does not follow panning and can fail — the
vector path has neither property. The Overpass read is shared with the
risk-feature import, which is a **mission-planning** function and keeps fetching
real footprints on any basemap; only the display branch is basemap-dependent.

The anchors are what make raster and vector one code path: a raster style
contains none of them, `insertLayersAt` appends when its anchor is absent, and
`resolveAnchor` returns `undefined` (= append) — exactly the pre-anchor
behaviour. Anything that reaches for a bare anchor constant as a `beforeId`
blanks a raster map, because MapLibre throws on a `beforeId` naming a layer the
style does not contain.

## Mission map: authoring stands down on an approved plan

The C2 mission map has two modes behind one toolbar button — **Edit** (draw and
reshape) and **View** (the same geometry, nothing armed). The operator picks
between them, and the map also picks for them: approving a mission commits its
plan to the C2, so leaving the map armed over dispatched geometry is an
invitation to edit something that is already on its way to a robot.

The rule is a pure function (`widgets/map-view-mode.ts`), not state:

- `isMissionCommitted(status)` — `ACCEPTED`, `STARTED`, `PAUSED`. Terminal and
  failed states are **not** committed: those missions get refined and
  re-submitted, which is authoring, and `allowedActions` keeps Submit available
  there. A status that still offers Approve must never read as committed; the
  test asserts that across the whole enum.
- `resolveViewOnly({readOnly, inMissionContext, status, editUnlockedAt})` — the
  operator's own View choice wins; otherwise a committed plan stands authoring
  down, unless the operator has deliberately taken Edit back _at that status_.

Three things it is careful about. It is **derived** — a status-driven `setState`
in an effect would re-render on every feedback message. It is a
**transition, not a lock** — the remembered `editUnlockedAt` is what lets an
operator edit an approved plan on purpose while the next transition
(approved → started) still stands the map down. And it is **scoped to the
mission context**, because roads, geofences and risk areas belong to the map, not
to a mission: an operator mid-polygon must not be thrown into View because
someone else approved a mission elsewhere. Disarming happens in the effect that
already decides the terra-draw mode (to `static`), not by resetting the tool, and
the toggle's title names the reason so a stand-down nobody asked for does not
read as a broken toolbar.

## Widget families that carry their own data

The contract above assumes a widget is configured with topics and reads them
through `useLocalDataSource` or the subscription registry. One family
deliberately does not: the **Teodor EMI cockpit**
([knowledge/datasources/teodor-emi.md](../datasources/teodor-emi.md)) registers
ten widgets that resolve their own source through a shared module store, so any
of them can be dropped on an ordinary workspace with nothing to configure but a
title.

Two consequences worth knowing before copying the shape:

- **A panel whose body is gated does not exist until it is online.** Those
  widgets sit inside `DatasourceGate`, so anything that measures or observes the
  host element has to react to it _arriving_ — a callback ref, not an effect
  keyed on a `useRef` object, which never re-runs and leaves every canvas blank.
- **Charting there is raw canvas, not uPlot.** Not a rejection of the standard
  time-series widget: those panels decimate to one min/max pair per pixel column
  so a repaint costs the panel width rather than the recording length, and
  having done that there is nothing left for a chart library to do. A widget
  showing a few thousand points should still use uPlot.

A widget that needs a `TemplatesProvider` in its own page must mount one:
`GlobalDataSourcesProvider` and the grid engine both call `useTemplates()`, which
throws when the provider is absent. Core ships `temphandleLoad`/`temphandleSave`
for pages that cannot reach the app's Prisma helpers.

## Findings on the mission map: one record, one layer

`payload_msgs/msg/Finding` states it in its own header: _"Cue, contact and item
are THE SAME RECORD at different support depths — the name is derived, not
stored."_ So the C2 mission map draws **one** findings layer
(`plugins/ormi-c2-control/src/widgets/findings-layer.tsx`) and encodes the
depth as visual **weight**, and an operator-placed `cue` map feature is lifted
into the same record (`cueFeatureToFinding`) rather than given a layer and a
palette of its own — `FeatureLayers` deliberately skips `feature_type === "cue"`
so it is not drawn twice, in two vocabularies, as if it were two things.

Four properties are load-bearing.

**The ingest does not go through `LocalDataSourcesProvider`.** That provider
keeps one value per topic per ~30 Hz drain tick, which is right for a value
being _observed_ and wrong for a stream being _accumulated_: a burst of findings
would arrive as whichever one happened to be last in the tick, and the map would
be short by exactly the findings nobody ever saw. The subscription goes through
`getDatasourceSubscriptionRegistry` with `lossless: true` on the topic — the
consumer's declaration, per the losslessness rule — the same route
`ormi-foxglove`'s transform manager takes. `lossless` is a _request_, though,
and only a coalescing datasource reads it, so the store counts what it received
and what it could not place and the map **renders both numbers**. Hiding them
would put the layer back in the position of being quietly short.

**The name is derived from support AND the confidence basis.** Any supporting
uid makes a contact; none is a cue _only when_ the statistic type is
`HUMAN_INSTINCT`. The message also names a corroborated "item"; nothing produces
or shows one since sensor fusion was dropped (2026-09-23: the fog's aggregator,
`/payload/item` and the `ItemsFound` condition are gone, and the map lost its
item topic slot). A contact is what one sensor reported. Support-emptiness alone is not the
test — a payload's own first report has no support either, and calling that a
cue would tell the operator a human had put it there.

**There is no essence.** MAF removed `Finding.essence` (2026-10-01), so ORMI
reads none: no "not real" ring, no simulated count, no essence row in a
contact's details. Reading the absent field had defaulted every MAF finding to
`ESSENCE_UNKNOWN` and ringed every real detection as not real.

**Findings are append-only, so the store never rewrites one.** A repeat for a
known uid may only _add_ a `superseded_by` the record does not yet carry;
nothing else on the incoming copy is adopted, because an operator may already
have dispatched an effector to where it said it was. A superseded finding is
drawn faded and _underneath_ the live ones, never removed — "this was withdrawn"
and "this never existed" are different answers.

## The mission behaviour graph, and where it is stored

`MissionConfig` has a vehicle list and an objective-geometry list and no way to
say "then", "when" or "who", so the behaviour an operator actually wants — two
survey agents sweeping zones while an effector holds at a waypoint until a
finding dispatches it — is authored in the graph editor
(`plugins/ormi-c2-control/src/widgets/mission-graph-editor.tsx`, `@xyflow/react`)
and lives in two places at once.

- **A node names an asset by `feature_id` and carries no coordinates.** Zones,
  waypoints and cues are assets. Geometry with two homes is two answers to
  "where", and nothing to say which one the planner used.
- **A mission is a map, its assets and a graph (2026-09-24).** Its waypoints,
  zones and cues are the MISSION's, saved as `"<mission_id>:assets"`
  (`{map, features}`, `widgets/mission-assets.ts`, store
  `state/mission-assets-store.ts`) next to `":graph"`; roads, risks and
  geofences stay the map's. Opening a mission shows its map (a mission with no
  map yet is placed on the one shown; with assets its map is fixed). Drawing,
  editing or deleting a waypoint / zone / cue while a mission is open changes
  the mission, saved by Save mission; the map's own ones are drawn faint as a
  library, and "Import into mission" copies one under a new id, so editing it
  never moves another mission's target. The graph editor's pickers and the
  compiler read the mission's assets: a target that is not one of them is
  `TARGET_MISSING`, a wrong type `TARGET_TYPE` — the codes the fog raises at
  submit, when it snapshots the assets and sends the planner each target's
  shape (the planner looks nothing up in MapDB, and refuses a step drawn on
  another map than the one it has loaded). The **C2 Mission Assets** panel
  (`mission-assets-panel.tsx`) lists them by type with the graph nodes that
  use each, the map's own ones to import, rename/remove and Save mission;
  picking one flies the map to it and selects its nodes in the graph editor,
  and a pick on the map selects it there (`state/asset-focus-store.ts`).
  Under the assets, in both contexts (and alone when no mission is open), the
  panel lists the shown map's own features by layer (`map-layers-section.tsx`,
  fed by `state/map-layers-store.ts`, which the mission map publishes): a row
  picks the feature on the map, flies to it and, with the Edit tool on, opens
  it with its handles; each layer has a hide (not drawn, so not picked) and a
  lock (drawn, never picked). A map click looks a few pixels around the
  pointer and picks the most specific feature (a point, then a line, then the
  smallest area: `map-pick.ts`), so a geofence drawn over a site no longer
  swallows every click inside it.
- **Execution ("then") edges carry the agent assignment downstream to
  everything reachable; data edges do not.** Consuming a finding is not being
  commanded by whoever produced it, so the marker stays the effector's job
  whoever found the thing.
- **`compileMissionGraph` emits only what the C2 can hold** — the vehicle
  allocation and the objective's `{ feature_id }` references — and reports
  everything else as an issue rather than flattening it into a field that looks
  like it was honoured. It is deterministic, because the output feeds a save and
  a compile that reordered `geometries` would make every mission read as dirty.
- **The graph editor replaced the mission-editor form, it does not sit beside
  it.** A second panel authored the same mission as a form — name, behaviour,
  vehicle checkboxes, objective-geometry list, plus a collapsed JSON-Forms
  "advanced" block — and was removed (2026-09-22): behaviour, vehicles and
  geometry belong on the map, beside the geometry they describe, and the
  sequencing belongs in the graph. One consequence was a real loss and has been
  absorbed: renaming a mission. The graph editor's toolbar carries the mission
  **name** input, writing through `editMissionDraft` to the shared draft — the
  same store and the same save mechanics the map uses, never a second save
  path. The other is still open: `missionAdvancedSchema`
  (`plugins/ormi-c2-control/src/types/mission-config-schema.ts`) — the deep
  optional `objective.arrival_time` block — is rendered by nothing at all;
  `mergeStoredMission` preserves it across a save, so a config that already
  carries it keeps it, but no operator can author or correct one. The schema
  is kept intact so the block can be re-homed on the map.
- **The retired mission fields are dropped, not preserved.** The `transit`
  and `start` blocks (transit and start vehicle constraints such as
  `max_speed`, acceleration, jerk and slopes; formation; optimisation weights)
  and the objective's `vehicle_formation` / `vehicle_formation_distance` are
  gone from the model, the schema and the validator. MAF initializes a mission
  from `{ mission_id, graph_ref, vehicles }` alone; the fog, planner and edge
  code read none of these fields (speed is capped by each robot's own
  `vehicle.max_speed`, behaviour comes from the graph) and the database server
  only stores them. `cleanMissionConfig` drops them (`RETIRED_MISSION_KEYS` /
  `RETIRED_OBJECTIVE_KEYS` in `c2-types.ts`), so a mission stored before their
  removal loads, validates and saves, and its next save (which replaces the
  stored document) writes it without them. Duplicating a mission drops them
  too. There is no read-side shim: the loaded draft may still carry them until
  that save, and nothing reads them.
- **One author, and the shared draft is the truth.** There used to be a
  `MissionOwnedFields` quartet — `objective.geometries`, `vehicles`, `behavior`,
  `name` — that the MAP claimed and overwrote from its own panel state on every
  save, while `compileMissionGraph` emitted the same first three into the same
  shared draft. Two authors over one set of fields is last-writer-wins, and the
  map's save was always the last writer: a graph could compile a correct
  allocation and the map's next save threw it away with nothing on screen saying
  so. Removed (2026-09-23). The map no longer authors any mission field: its
  behaviour dropdown is gone (NAVIGATE/COVERAGE are action nodes and `behavior`
  is derived from them), its objective-geometry list, edit and delete are gone,
  and clicking an agent marker now toggles an `agent` NODE through
  `toggleAgentNode` + `editMissionGraph` instead of writing `draft.vehicles`.
  The save reads the shared draft and folds it onto the freshly-fetched stored
  config (`mergeStoredMission`), so the draft wins every field it carries and
  every field only the server has survives verbatim. Because the write widened
  from four fields to the whole draft, the in-flight concurrency guard widened
  with it — `missionDraftSignature` replaces `missionOwnedFieldsSignature`; a
  narrower signature under a wider write is how a concurrent edit gets silently
  overwritten.
- **Every draw is an asset.** A finished draw has exactly one route: the inline
  naming prompt, saved as a named, typed MapDB feature, referenced afterwards by
  `feature_id` from a graph node. The mission-context branch that appended the
  shape straight onto `objective.geometries` as inline geometry is gone, and so
  are the converters that produced that form (`drawFeatureToInlineGeometry`,
  `inlineToDrawFeature`) — the route cannot be rebuilt by accident.
  `mission-geometry.ts` still READS inline geometry, so missions stored before
  this still draw. **Re-typing an asset is constrained to its geometry class**
  (`retypeTargets` / `canRetypeFeature`, derived from `FEATURE_TYPE_GEOMETRY`):
  `PUT /maps/:name/features/:featureId` replaces through `normalizeFeature`,
  which validates the type against `GEOM_FOR_TYPE`, so geofence ⇄ risk ⇄ zone
  and waypoint ⇄ cue are legal and `road` is alone. The illegal options stay
  visible and disabled, saying what geometry they would need, and the write
  refuses one anyway — a second hardcoded list is how a client starts offering a
  save the server rejects.
- **Free text is for names, and for nothing else.** The mission name, a node
  `label` and a flag name are typed; everything else a node carries is
  dispatched and is therefore picked. An action comes from `GRAPH_ACTIONS`,
  with the ones that have no edge executor (`MARK`, `NEUTRALISE`) **marked
  rather than hidden** — the graph is allowed to express intent the edge cannot
  run yet, and an operator who authors `NEUTRALISE` and is told nothing will
  believe an arm moved. A condition is built field by field off
  `CONDITION_OP_SHAPE`, which is the single table read off the fog's own
  `evaluate()` switch: the form renders only the fields the chosen op actually
  reads, so `AgentHolding` gets no threshold control at all, and changing the op
  re-normalizes through `normalizeCondition` rather than leaving a stale zone id
  under a form that stopped showing it. A second rule table in the UI would
  drift the day an op changed, silently.
- **The asset list tracks the map** (superseded 2026-09-24: the editor now
  lists the MISSION's assets; the catalogue still feeds the map's own panels).
  The editor used to fetch features once on
  mount from a map it resolved independently, so it could describe a different
  map than the one beside it and a zone drawn on the map never reached the
  dropdown. It now reads the **per-map feature catalogue** in
  `state/c2-catalog-store.ts`, which the mission map publishes from the one
  place every mount, map switch, save, delete and OSM import already goes
  through (`fetchFeatures`). The catalogue is **replace-per-map, never merged**:
  merged, map B would offer map A's zones and a deleted zone would stay
  offerable forever. Which map is resolved as configured-map → the **shared
  active map** (`selection-store.ts`, published by the mission map) → the first
  in the registry; the editor still fetches for itself when nothing has
  published that map, because the two panels are independent and each has to
  work alone.
- **The C2 refuses an uncompiled mission, and ORMI is what states the verdict.**
  The compiler is TypeScript and lives in the browser, so the server cannot
  re-run it: ORMI states, the C2 enforces. A save writes `graph_ref` plus two
  more **scalars** onto the draft — `graph_compiles` (true only when
  `graphCompiles(issues)`, recomputed against the graph actually being written
  so a stale `true` from an earlier save cannot survive) and the **derived**
  `behavior`, which is why the behaviour dropdown was removed: the graph already
  says what the mission is, and a dropdown that can disagree with the geometry
  is a dropdown that will. These scalars live on the stored mission only:
  initialize on `:5001` carries exactly `{action, mission_id, graph_ref,
vehicles}` and refuses any other field with 400 `UNKNOWN_FIELD` (MAF #168),
  so the fog reads behaviour from the graph, and each robot's
  `vehicle.max_speed` caps its speed. The same verdict is unmissable in the
  toolbar, because a mission the C2 will refuse must be refusable before it is
  sent.
- **The graph is NEVER a field on `MissionDraft`.** The graph is a sibling
  document in the same `missions` collection under `"<mission_id>:graph"` (the
  Mongo schema there is `strict: false`, and `POST /missions` accepts only a
  UUID `mission_id` or `<uuid>:graph` / `<uuid>:assets`), and the mission
  carries a `graph_ref` string pointing at it. Siblings are read one document
  at a time through `GET /missions/:mission_id` (`C2Call.MissionsGet`). Only a
  404 with code `MISSION_NOT_FOUND` means "nothing stored"; any other answer is
  a failed read, never an empty graph. `GET /missions` returns missions only
  (MAF #63). `normalizeMissions` still filters sibling ids out of the browser
  as a guard. Deleting a mission deletes its graph document with it, because
  nothing else ever would.
- **One "Save mission" saves the mission AND its graph**
  (`state/mission-save.ts`, `saveMissionWithGraph`), from the map, the graph
  editor and Submit alike. They used to be two buttons in two panels, and the
  gap was a real divergence: the fog runs the SAVED `"<mission_id>:graph"`
  while Submit sent the live draft, so an unsaved graph was submitted as one
  thing and run as another. Order, because `:5000` has no transaction: the
  graph document first (so `graph_ref` never names nothing), then the mission
  with `vehicles` / `objective.geometries` / `behavior` / `graph_compiles`
  re-derived from the graph just written; a failure after the first write says
  the graph was saved and the mission was not. Submit saves unsaved edits
  first and does not submit if that fails. Duplicate copies the graph document
  under the new id and rewrites `graph_ref` (it used to keep the original's,
  which the fog never finds). The mission's map and assets are part of it,
  written first (`":assets"`, then `":graph"`, then the mission); Duplicate and
  Delete carry both sibling documents.
- **The agent flows through the graph (schema 3, 2026-09-24)**
  (`widgets/mission-graph-ports.ts`, mirrored by the fog's `mission_program.hpp`).
  Every edge is `{source, source_port, target, target_port}` and joins an output
  to an input of the same type: the robot (`agent`), places (waypoint / zone),
  true/false, contacts (event). Each step takes the robot in and hands it on;
  an action also says `done` and a Coverage reports `on contact`. A **Hold
  until** keeps the robot until all (or any) of what is wired in holds — a
  step's `done` ("agent 2 holds until survey 1 of agent 1 is done"), a time, a
  contact count. An **On contact** node sends its robot to each contact of one
  Coverage in turn (FIFO; its `position` is the loop's Navigate target, the
  loop comes back into the node) and lets it go on `no more`. An action's
  target is picked on the node or wired from an asset node. The canvas
  refuses a mismatched drag (and says why), re-wires a single port instead of
  refusing it, and a wire dropped on empty canvas offers only nodes that would
  be wired — a new step is spliced INTO the chain, never beside it (before an
  On contact node, its own loop's way back stays). **No legacy:** an older
  graph is not read; the editor opens an empty canvas
  saying so, and the next save replaces it. Two xyflow traps met here: a handle
  ADDED to a node that keeps its size is never measured (call
  `useUpdateNodeInternals` when the port set changes), and keys pressed in a
  control inside a node bubble to xyflow's node key handler through Radix
  portals (give the trigger and the content `nokey`).
- **Editing tools (2026-09-24; undo reworked 2026-11-24).** Undo / redo is
  ONE history per mission across its three working copies (draft, graph,
  assets): `state/mission-history.ts` (pure snapshot commands, gesture
  folding, depth 100), `state/mission-history-store.ts`
  (`useMissionUndoState`), `state/mission-undo.ts` (`editMission` for a
  cross-part edit as one step, `undoMission` / `redoMission` through each
  store's non-recording restore). Each store keeps `savedSig`, so an undo
  back to what was saved is clean; the graph editor's allocation write to the
  draft is folded into the graph step it follows (`derivedFrom`), the save's
  own compile write is never recorded, and Save keeps the history. Ctrl+Z /
  Ctrl+Shift+Z in either panel, and Undo / Redo on both toolbars, reach it;
  the map's open edit and group move go first (`widgets/editor-undo-route.ts`).
  A load with different content or a deleted mission clears it; view only
  freezes it. The position changes of one drag share a gesture key, so a
  whole move is one step. Also a
  minimap, **Tidy** (`layoutLanes`: one lane per agent, its steps in the order
  the robot takes them, what feeds a step below it — itself undoable), and
  Ctrl+C / Ctrl+V of nodes with the edges between them (never an agent node:
  AGENT_TWICE).
- **Editor keys belong to one panel (2026-11-24).** The map, the node
  editor and the Assets panel each listen on the window, but a key is the
  panel's that holds focus, else the one last pressed in
  (`widgets/editor-keys.ts`: `data-editor-panel` / `data-editor-panel-id` on
  each root, `ownsEditorKey`, one shared pointer-down tracker). One pure
  dispatcher (`editorKeyAction`) gives Delete, Escape, Enter and Ctrl+Z the
  same meaning in every panel. xyflow's own Delete is off
  (`deleteKeyCode={null}`): Delete with focus on the map never deletes
  nodes, and Ctrl+Z in the node editor never steps the map's open edit (the
  map's inner histories only answer keys that are the map's). Escape takes
  one step outwards per press and never deletes. Mission items (nodes,
  links, mission assets) are deleted at once, one step, and a notice
  ("Deleted 2 steps", `widgets/undo-notice.ts`) carries Undo while that step
  is still on top of the history; a stored map feature still asks (its
  DELETE is final). Delete, Deselect, Undo and Redo are also buttons.
- **One selection across the editor's panels (2026-11-24).**
  `state/editor-selection-store.ts` holds `{ items, owner, group }`: map
  features, mission assets, graph nodes and links, owned by the panel that
  picked them (map, graph or assets). The map's pick and group, the node
  editor's selection (xyflow controlled) and the Assets panel's selected
  asset are all read from it through primitive id-key snapshots
  (`useSelectedIds`), so a panel re-renders only when its own ids change.
  `asset-focus-store` and `graph-focus-store` are adapters over it; moving a
  view is a separate reveal channel (`requestReveal`), used only by an
  explicit "show me this". What another panel's selection relates to
  (`widgets/related-items.ts`: the asset a node targets, the nodes that
  target an asset) is outlined, dashed on the map (`c2-related-selection`)
  and as `c2-related` on the node, never selected and never flown to. The
  old `map-editing-store` (pickedFeature, draftGeometry) had no caller and is
  gone.
