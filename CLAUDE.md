# ORMI

ORMI (Open Robotic Management Interface) is a modular web platform for monitoring and controlling heterogeneous robotic systems in real time: a Next.js dashboard of configurable widgets fed by pluggable datasources (ROS 2 / rosbridge, Foxglove, Tello, REST, C2). Built by the Robotics and Autonomous Systems Laboratory, Royal Military Academy of Belgium.

@AGENTS.md

## Claude Code specifics

- **Area rules** in `.claude/rules/` load by path when you read or edit a matching file. Before planning a change, read the rule files for the paths it will touch, since a plan made before any file is opened has not seen them.
- **Subagents** (`.claude/agents/`): `architect` for design, placement and UI/UX critique; `implement` for building; `code-review` and `security-audit` (both read-only) to verify. A non-trivial feature chains architect → implement → code-review + security-audit. Lookups you can do in a few tool calls stay inline.
- **Skill**: `create-plugin` scaffolds a new `ormi-*` plugin.
- **Issues and milestones** (work in progress): use `gh issue` / `gh api repos/{owner}/{repo}/milestones`. Creating, closing or commenting on an issue is outward-facing: confirm first unless the user asked for it.
- **Stele** (`project/ormi`, knowledge only): decisions and documentation. Search it before a design decision; never write plans, status or to-dos there.
- `packages/ormi-core` edits prompt for permission by design; that prompt is the approval checkpoint of the core rule, not an obstacle to route around (no Bash writes into core).
