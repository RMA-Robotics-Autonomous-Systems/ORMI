---
paths:
    - "packages/utils/src/basemap*"
    - "packages/utils/src/style-layers.ts"
    - "packages/utils/src/map-*"
    - "packages/ormi-core/src/map-layers/**"
    - "packages/ormi-core/src/renderers/map-layers-select-renderer.tsx"
    - "plugins/ormi-map-servers/**"
    - "plugins/ormi-c2-control/src/widgets/**"
    - "plugins/ormi-std-widgets/src/widgets/maps/**"
    - "plugins/ormi-emi-bag-analyzer/src/components/playground/gps-map-advanced.tsx"
    - "plugins/ormi-emi-bag-analyzer/src/components/playground/map-layers-storage*"
    - "apps/web/app/api/map-servers/**"
    - "apps/web/lib/map-servers/**"
    - "apps/web/lib/validations/map-server.ts"
    - "apps/web/lib/data/prisma-map-servers.ts"
---

# Maps, basemaps and map servers

MapLibre widgets, basemap styles, zoom, map-server registry and raster overlays. Part of the ORMI rulebook (`AGENTS.md`); same authority. Map-server detail: `apps/web/content/docs/Map-Layers.md`.

## Basemap styles and anchors

- Anchors: bundled vector styles (`packages/utils/src/basemap-styles/`) carry no-op layers `ormi-anchor-imagery`, `-overlay` (raster overlays, radar), `-graticule`, `-top`. Insert through `insertLayersAt` / `ORMI_STYLE_ANCHORS` (`style-layers.ts`), never at a computed index.
- A `beforeId` comes from `resolveAnchor(style, anchor)`, never a bare anchor constant: `addLayer` throws on a missing layer and raster basemaps have no anchors, so a hardcoded one blanks the map. Sole exception: `RasterOverlayLayers` and C2's `RainviewerOverlay` pass candidate `beforeIds` resolved against the live map by `applyRasterLayerOrder` (re-applied on `styledata`).
- A bundled style is only obtained from its factory (a `structuredClone` of a frozen literal): MapLibre mutates what it is handed, so sharing one object between two maps is an intermittent bug. The vector source keeps its TileJSON `url`, never inlined `tiles` (the tile path rotates weekly). Style payloads are not barrel-exported: import `@workspace/utils/basemap-style`.
- 3D buildings: every vector style has a hidden `fill-extrusion` named `ORMI_BUILDINGS_3D_LAYER` (`minzoom: 14`, so a toggle says "(zoom 14+)"); never re-declare the id (`basemap-styles.test.ts`). A map that hosts imperative layers (C2's terra-draw `td-*`) flips it with `setLayerVisibility` and re-applies on `styledata`, never by rebuilding the style object (`setStyle` diff deletes the draw layers). The std map may flip inside the style.
- Raster basemaps bring their own footprints (MapTiler on the std map, Overpass on C2); the fetch stands down when `isVectorBasemap(mapUrl)`, so one city is never extruded twice. C2's Overpass read that imports `risk` features keeps fetching regardless.

## Zoom and map chrome

- The map's `maxZoom` is `MAP_MAX_ZOOM` (24, `basemap-providers.ts`) on both `<MapLibreMap>` elements, deeper than any basemap publishes on purpose (robot scale).
- A raster source declares `maxzoom` from `RasterBasemapProvider.maxSourceZoom` (`basemapMaxSourceZoom`; unknown operator URLs declare none), or OSM/OpenTopoMap/Esri 404 into a blank basemap.
- A layer `maxzoom` hides the layer; never set one on the basemap (`maxzoom: 22` on `simple-tiles` blanked it past z22). Asserted in `use-map-style.test.ts` and `hooks/__tests__/useMapStyle.test.ts`.
- Both maps render `MapChrome` (`@workspace/utils/map-chrome`, own subpath because it imports `react-map-gl`): one cluster for compass and scale bar, never MapLibre's `ScaleControl`/`NavigationControl` (white box on dark, wrong sub-metre rounding). Compass click calls `resetNorth`, never `resetNorthPitch` (the std map opens at pitch 45). One `move` subscription through `useSyncExternalStore` over a quantised snapshot; arithmetic is pure in `map-scale.ts` / `map-orientation.ts`.
- Overlays ORMI places over a map must not cover the MapLibre attribution (bottom-right, licence requirement).

## Map-server registry and raster overlays

Full design in `Map-Layers.md`. A map never owns a raster list: layers come only from the operator's registry (Settings > Map servers), and a map stores `MapLayerRef { serverKey, layerId, enabled, opacity }` (identity only) through `mapLayersProperty` / the `mapLayersSelect` renderer, read at render per the config-dialog-choices rule. A server is a per-user Prisma `MapServer` reached only via `apps/web/lib/data/prisma-map-servers.ts`, behind `withAuth` + Zod `/api/map-servers`. It is not a datasource. Adapters (`MapLayerProviderDefinition` on `PluginsHooks.MAP_LAYER_PROVIDERS`, in `plugins/ormi-map-servers`) declare auth kinds only; core owns `mapServerAuthProperty` / `resolveMapServerAuth`, so an adapter never sees a secret.

Security constraints, all load-bearing:

- No server-side fetch and no proxy: discovery and tiles are browser-direct, so the server never dereferences a stored URL (no SSRF). Browser rules apply (mixed content, CORS preflight naming `Authorization`).
- Secrets (`MAP_SERVER_SECRET_FIELDS`) are `writeOnly`, never in `summaryProps`, a `MapLayerRef`, catalogue `params` or a `serverKey`; returned only on the owner's read; never logged. A stored secret belongs to its server: an edit that changes the `serverKey` keeps none (`mergeMapServerSettings` makes a re-keying PUT without it a 400).
- Auth is scoped to the server's URL prefix on every path (`transformRequest` via `isUnderServerPrefix`, discovery `createAuthedFetch`, the connection test), through core's `authForUrl`. Keep `transformRequest` identity-stable and compose with `composeTransformRequest`.
- A URL with userinfo is refused, never stripped (`parseServerUrl` and the API). A server URL, template or COG URL whose query has a credential-like key is refused. The pattern lives twice, in `plugins/ormi-map-servers/src/shared/url-safety.ts` and `apps/web/lib/validations/map-server.ts` (the app cannot import a plugin): change both.
- A layer id never contains a raw URL: `credentialFreeLayerId` (title slug plus hash of the query-less URL).
- Attribution goes through `sanitizeAttribution` before MapLibre's `innerHTML`; the API refuses `<` in it.
- The API reads bodies through `readJsonBody` (413 over `MAP_SERVER_LIMITS.bodyBytes`), enforces the `MAP_SERVER_LIMITS` caps, and answers every response, the 401 included, with `Cache-Control: no-store` (`withNoStore` outside `withAuth`).
- Every map passes `onError={handleMapError}` (the default logs the request URL, which can carry a token). A session change reloads the registry with `refresh({ discard: true })`.

Behaviour:

- Maps render from the stored catalogue snapshot and never fetch capabilities on open; Refresh is the only re-discovery and a failure keeps the old snapshot.
- Refs are never dropped: each resolves to `ok` / `missing-server` / `missing-layer` / `adapter-unavailable` / `not-web-mercator`, stale ones named in the unsupported vocabulary. The registry is a discriminated union (`unavailable` / `waiting` / `settled` / `failed`); the dialog writes nothing until settled.
- Layers are declarative `<Source>`/`<Layer>` children (`RasterOverlayLayers`), sources carry `bounds` and a clamped `maxzoom`, and the style object is never touched (keeps terra-draw alive).
- Core subpaths: `map-layers/model` (React- and maplibre-free; API routes and adapters import only this), `map-layers`, `map-layers/map` (react-map-gl runtime). None is re-exported from a barrel.
