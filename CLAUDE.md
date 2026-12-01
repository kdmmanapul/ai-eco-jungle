# EcoFight

A live, autonomous jungle ecosystem that people watch in a 2.5D isometric view. Creatures run on a deterministic rule-based simulation; spectators predict outcomes and drop items using a free play currency (Seeds); Claude narrates and paces the show. No real money.

## Where things are

- `documentation/canon.md`: every name, id and tuning number. Read it before naming or numbering anything.
- `documentation/product/`: vision, game design, economy, roadmap (the roadmap says which phase we are in).
- `documentation/architecture/`: system overview, simulation, realtime protocol, data model, narrator, decision records.
- `documentation/deployment/`: Render setup and environment variables.
- `documentation/claude/`: these rules and the harness (hooks, subagents, skills).
- `assets/`: source art (SVG). `assets/STYLE-GUIDE.md` has the art rules.
- `web-app/`: the pnpm workspace (`apps/web`, `apps/game-server`, `packages/sim`, `packages/shared`, `packages/db`, `tools/sim-harness`).

## Rules

The rules below apply everywhere. Each folder under `web-app/` and `assets/` has its own `CLAUDE.md` that adds the rules for that area.

@documentation/claude/rules/general.md
@documentation/claude/rules/typescript.md
