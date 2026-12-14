# ORMI

Bun + Turbo monorepo: a Next.js app in `apps/web`, shared libraries in `packages/`, feature plugins in `plugins/`. Path-scoped rules in `.claude/rules/` cover the traps of each area.

## Commands

Run from the repo root.

| What                          | Command                                                                                 |
| ----------------------------- | --------------------------------------------------------------------------------------- |
| Typecheck / lint / unit tests | `bun run typecheck`, `bun run lint`, `bun run test` (one package: `--filter=<pkg>`)     |
| Format                        | `bun run format`                                                                        |
| Production build              | `bun run build`                                                                         |
| E2E (Playwright, C2 flows)    | `bun run build` at the root, restart the server, then `cd apps/web && bun run test:e2e` |

`next dev` hides a class of failures that only a production build shows (worker chunk loading, dev-only plugin gating, React Compiler output): check those changes with `bun run build`, and judge performance on a production build only.

## Project rules

- When the user pastes an error message, explain the likely cause and propose a fix for them to apply instead of applying it. Once they ask you to apply it, go ahead.
- A change in `packages/ormi-core` needs the user's approval for that change, a list of what it affects, and updated docs in `apps/web/content/docs`. Editing core prompts for permission; that prompt is the approval point.
- Ask before adding a package, app or top-level directory, and before any Prisma schema change or migration (never edit a merged migration).
- No compatibility shims: a breaking change updates every caller, after the user agrees to it.
- `apps/web/content/docs` is a git submodule (the GitHub wiki): commit doc changes there as well as bumping the pointer.
- Commit messages carry no `Co-Authored-By` trailer or other tool attribution.
- Work in progress (plans, next steps, bugs, status) goes in GitHub issues and milestones (`gh`), never in repo files or Stele. Stele `project/ormi` holds knowledge only: decisions with their reasons, and documentation. Code comments never cite plans or phase numbers.
- The architecture is described only by the LikeC4 model in Stele `project/ormi/architecture` (`c4_views`, `c4_view`, `c4_element`). A structural change (new or changed component, plugin, datasource or data-flow edge) updates those c4 notes and keeps `c4_check` clean.
