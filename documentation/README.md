# EcoFight documentation

EcoFight is a live, autonomous jungle ecosystem that people watch in a 2.5D isometric view. Creatures run on a rule-based simulation; spectators predict outcomes and drop items using a free play currency called Seeds; an AI narrator tells the story.

## Start here

1. [product/vision.md](product/vision.md): what it is and who it is for.
2. [product/game-design.md](product/game-design.md): the world, the creatures, seasons, and what spectators can do.
3. [architecture/overview.md](architecture/overview.md): how the system fits together.
4. [product/roadmap.md](product/roadmap.md): the phases and where we are.

## Everything

| Doc | What it covers |
|---|---|
| [canon.md](canon.md) | Every name, id, price, count and timing. The single source of truth; other docs and the code must match it. |
| **Product** | |
| [product/vision.md](product/vision.md) | The pitch, audience, design pillars, what it is not. |
| [product/game-design.md](product/game-design.md) | World, species, food web, creature model, seasons, Contenders, The Flood, spectator actions, events. |
| [product/economy.md](product/economy.md) | Seeds: where they come from and go, prediction pools, drop pricing, ledger principles, abuse risks, and what changes if real money is ever added. |
| [product/roadmap.md](product/roadmap.md) | Phases 0–5 with "done when" checklists, and the main risks. |
| **Architecture** | |
| [architecture/overview.md](architecture/overview.md) | Services, packages, end-to-end flows, trust boundary, failure handling. |
| [architecture/tech-stack.md](architecture/tech-stack.md) | Each technology choice and why, including Next.js vs Vite. |
| [architecture/simulation.md](architecture/simulation.md) | How the simulation engine works and stays deterministic. |
| [architecture/realtime-protocol.md](architecture/realtime-protocol.md) | The messages between browser and game server. |
| [architecture/data-model.md](architecture/data-model.md) | Database tables and their rules. |
| [architecture/ai-narrator.md](architecture/ai-narrator.md) | The narrator and director: prompts, limits, cost, fallbacks. |
| [architecture/adr/](architecture/adr/) | Short records of the main decisions. |
| **Deployment** | |
| [deployment/render.md](deployment/render.md) | Deploying to Render and running it. |
| [deployment/render.yaml.example](deployment/render.yaml.example) | Draft Render blueprint. |
| [deployment/env-vars.md](deployment/env-vars.md) | Every environment variable. |
| **Claude** | |
| [claude/README.md](claude/README.md) | How the Claude Code rules and harness are wired. |
| [claude/rules/](claude/rules/) | The rules Claude follows, per area. |
| [claude/harness/README.md](claude/harness/README.md) | Hooks, permissions, subagents, skills. |
| [claude/harness/sim-harness-spec.md](claude/harness/sim-harness-spec.md) | The simulation test harness. |

Art lives in [`../assets/`](../assets/) with its own [style guide](../assets/STYLE-GUIDE.md). Code lives in [`../web-app/`](../web-app/).
