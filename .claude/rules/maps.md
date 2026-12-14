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

Map-server design: `apps/web/content/docs/Map-Layers.md`.

## Basemaps

- Insert layers through `insertLayersAt` / `ORMI_STYLE_ANCHORS` with a `beforeId` from `resolveAnchor(style, anchor)`, never a bare anchor constant or computed index: raster basemaps have no anchors and `addLayer` throws on a missing one, blanking the map.
- Get a bundled style only from its factory: MapLibre mutates what it is handed, so a shared object between two maps is an intermittent bug. Keep the vector source's TileJSON `url` (the tile path rotates weekly).
- Toggle 3D buildings (`ORMI_BUILDINGS_3D_LAYER`) with `setLayerVisibility` on maps that host imperative layers (C2's terra-draw `td-*`), never by rebuilding the style (`setStyle` diff deletes the draw layers).
- A layer `maxzoom` hides the layer: never set one on the basemap. A raster source declares `maxzoom` from `basemapMaxSourceZoom`, or OSM/OpenTopoMap/Esri 404 into a blank basemap.
- Use `MapChrome` (`@workspace/utils/map-chrome`), not MapLibre's `ScaleControl` / `NavigationControl`. Compass click calls `resetNorth`, never `resetNorthPitch` (the std map opens at pitch 45).

## Map-server registry and raster overlays

A map stores only `MapLayerRef` identity; layers come from the operator's registry, never a map-owned raster list. A map server is not a datasource. Adapters declare auth kinds only, so they never see a secret.

Security constraints:

- No server-side fetch and no proxy: discovery and tiles are browser-direct, so the server never dereferences a stored URL (no SSRF).
- Secrets (`MAP_SERVER_SECRET_FIELDS`) are `writeOnly`, never in `summaryProps`, a `MapLayerRef`, catalogue `params`, a `serverKey` or a log. A stored secret belongs to its server: re-keying keeps none.
- Auth is scoped to the server's URL prefix on every path (`authForUrl`, `isUnderServerPrefix`).
- A URL with userinfo, or a query with a credential-like key, is refused, never stripped. The pattern lives twice (`plugins/ormi-map-servers/src/shared/url-safety.ts`, `apps/web/lib/validations/map-server.ts`; the app cannot import a plugin): change both.
- A layer id never contains a raw URL (`credentialFreeLayerId`). Attribution goes through `sanitizeAttribution` before MapLibre's `innerHTML`.
- Every map passes `onError={handleMapError}`: the default logs the request URL, which can carry a token.
- Map-server API responses carry `Cache-Control: no-store`, the 401 included.

Behaviour:

- Maps render from the stored catalogue snapshot and never fetch capabilities on open.
- Overlays are declarative `<Source>`/`<Layer>` children (`RasterOverlayLayers`); never touch the style object (keeps terra-draw alive).
- `map-layers/model` is the only core subpath API routes and adapters import (React- and maplibre-free).
