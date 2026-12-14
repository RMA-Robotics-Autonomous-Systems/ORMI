# ORMI Engineering Rules

The authoritative rulebook for this repo. When it and nearby code disagree, the rules win for new code; note the drift rather than refactoring it unasked. A durable rule introduced or confirmed during a task is recorded in the same change: here if it applies everywhere, otherwise in the matching `.claude/rules/` file.

## Repo map

```
apps/web/            Next.js 16 app router (React 19), API routes, Prisma + NextAuth server code
packages/ormi-core/  Core library: dashboard, widgets, datasources, renderers, transforms (approval-gated)
packages/ormi-plugins/  Plugin base class, PluginsHooks, PluginsManager
packages/ormi-jsonforms/ JSON Forms integration for config schemas
packages/ui/         Shared Radix + shadcn/ui primitives, globals.css (the one Tailwind entry)
packages/utils/      createSafeContext, CLI (plugin-init), basemap styles, map chrome
plugins/ormi-*       Feature plugins (datasources, widgets, pages)
apps/web/content/docs/  Product docs (GitHub wiki submodule: commit there too)
```

- Reusable logic goes in `packages/`; feature extensions in `plugins/`; `apps/` only for the runtime surface.
- Plugins extend core through `PluginsHooks` filters/actions, never by importing app internals.
- No legacy shims. A breaking change needs user sign-off, a list of impacted areas, and every one of them updated.

## Commands

Bun + Turbo. Run from the repo root unless noted.

| What                          | Command                                                                            |
| ----------------------------- | ---------------------------------------------------------------------------------- |
| Typecheck / lint / unit tests | `bun run typecheck`, `bun run lint`, `bun run test` (filter with `--filter=<pkg>`) |
| Format                        | `bun run format` / `bun run format:check`                                          |
| Production build              | `bun run build`                                                                    |
| E2E (Playwright)              | root `bun run build`, restart the server, then `cd apps/web && bun run test:e2e`   |

## Verification

Typecheck, lint and tests are the floor, not the proof. Many rules in `.claude/rules/` name their own check, and they mean it: a **production build** for worker imports, dev-only plugins and anything compiler- or chunk-related; **a real browser** (local storage cleared for first-open paths) for UI behaviour; real touch input (CDP) for hold controls. Say plainly which checks ran and which did not. Profile performance on a production build, never `next dev`.

## Always-on rules

- **Error Handling Rule.** When the user pastes an error message, do not fix it directly: explain the likely cause and propose a solution for the user to apply. Once they ask you to apply it, proceed.
- **Core changes are approval-gated.** `packages/ormi-core` changes need (1) explicit user approval for that change, (2) a listed impact analysis, (3) updated docs in `apps/web/content/docs`. Claude Code asks before every edit there (`ask` rule in `.claude/settings.json`); approval for one change does not cover the next.
- **Ask first** for: a new package, app or top-level directory; a Prisma schema change or migration (never edit a merged migration); multiple approaches that change API shape, plugin contracts or UX.
- **Secrets** come from env / `docker-compose.yml`, never source, logs or commits.
- **Commit messages** carry no `Co-Authored-By` trailer or any other agent/tool attribution. Keep the message to the change itself.
- **Work vs knowledge.** Work in progress (plans, next steps, open bugs, status, deferred items) lives in GitHub milestones and issues (`gh`), never in repo files or Stele. Knowledge (decisions with their reasons, documentation) lives in Stele under `project/ormi`, and never carries status or to-dos. A finished issue that produced a durable decision leaves a Stele note; a decision that creates work leaves an issue. Reference the issue in commits/PRs. Code comments never cite plan docs, phase numbers or issue-local labels.
- **Architecture lockstep.** The Stele LikeC4 model (`project/ormi/model`, c4 notes read with `c4_views` / `c4_view` / `c4_element`) is the only description of the architecture: no prose note restates an element, relation or view. Knowledge about a component that is not structure (a rule, a decision, a limit) lives in its Stele area and rests on the element key (`project/ormi/model#<fqn>`). A structural change (container, component, datasource, plugin, data-flow edge) updates the c4 notes in the same piece of work, and `c4_check` stays clean.
- JSDoc on exported/shared modules; typed, stable public APIs. No side effects in render, no heavy logic in components, no overly broad context providers.

## The 10 implementation patterns

Examples live in `.claude/rules/server.md` (1, 2, 6, 7, 9) and `.claude/rules/plugins.md` (3, 4, 5, 8, 10).

1. **API responses** through `apiResponse(data, status)` (`apps/web/lib/api-utils.ts`), never `Response` / `NextResponse.json`.
2. **Zod `safeParse`** on every POST/PUT/PATCH/DELETE body before use; 400 via `apiResponse` on failure.
3. **Contexts** via `createSafeContext<T>(name)` (`@workspace/utils`).
4. **Plugin layout**: definitions in `export.ts(x)`, the `Plugin` subclass in `index.ts` registering `this.addFilter(PluginsHooks.X, { id, priority, filter })`.
5. **Datasource providers** are plain lifecycle components unless children consume shared reactive state.
6. **`withAuth(handler)`** on every protected route; never an inline `getServerSession`.
7. **Prisma** only through `apps/web/lib/data/prisma-*.ts` helpers.
8. **Widget gating**: a plugin whose widgets need its datasource type removes them in a `WIDGET_LIST_WITH_DATASOURCE` filter.
9. **Client HTTP** through domain API wrappers over `HttpClient` returning `ApiResult<T>`; no raw client `fetch()`.
10. **`WidgetDefinition.Component`** is a stable module-level reference, never an inline arrow in the factory.

## Area rules (`.claude/rules/`)

Path-scoped: Claude Code loads a file when it reads or edits a matching path. Other agents and humans: read the file for the area you touch before changing it.

| File                      | Covers                                                                                                                                                                                                                                                                                                |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `react.md`                | Single Jotai `appStore`, React Compiler with external stores, compiler coverage gate                                                                                                                                                                                                                  |
| `datasources.md`          | Subscribe idempotency, registry-before-READY, worker imports, `ws://` main-thread path, decode budgeting, losslessness, total `AVAILABLE_TOPICS` contributors, settings-content keys, RPC dispose, created topics, configuration identity, summary allowlist                                          |
| `topics.md`               | Publish/secondary slot markers, topic claims, command affordance, auto-bind, buffer depth, settled pickers, inline candidates, derived names, companion slots, slot widening, slotless claims, the one topic list                                                                                     |
| `widgets.md`              | Definitions valid on open, config-dialog choices at render, render-time registry reads, read-only definitions, dialog commit, offline gating, keyboard guard, pointer-hold controls, page-scoped widgets, seeded factories, plugin pages, stale configuration, error fallbacks, structural UI signals |
| `ui.md`                   | UI copy (no em dash, no reasons), colour tokens, Tailwind `@source`, third-party CSS, presets, motion, corners and display type, navbar centring                                                                                                                                                      |
| `maps.md`                 | Basemap anchors, zoom limits and map chrome, map-server registry and raster overlays                                                                                                                                                                                                                  |
| `dashboard.md`            | Panel FLIP motion, in-place FlexLayout model, workspace autosave, named defaults                                                                                                                                                                                                                      |
| `build-deploy.md`         | Docker image packaging, multi-arch publishing (arm64 is production), dev-only plugins                                                                                                                                                                                                                 |
| `c2.md`                   | Approved plan stands authoring down                                                                                                                                                                                                                                                                   |
| `emi.md`                  | Streamed derived columns, shared view-window modes                                                                                                                                                                                                                                                    |
| `server.md`, `plugins.md` | The 10 patterns with examples                                                                                                                                                                                                                                                                         |

## Reference docs

- `apps/web/content/docs/`: `Data-Flow.md`, `Plugin-System.md`, `Widgets.md`, `Dashboard-System.md`, `Map-Layers.md`, and the `*-API.md` references.
- Stele `project/ormi`: decisions, documentation, and the LikeC4 architecture model and views (`model/`).

## Definition of done

- Requirements and approvals confirmed (core, schema, breaking changes).
- Patterns and the area rules for every touched path followed.
- Tests that would catch the regression added, or the gap stated with a reason.
- Verification run as above, results reported faithfully.
- Docs (`apps/web/content/docs`), Stele (decisions, `model/`) and rules updated where the change affects them.
