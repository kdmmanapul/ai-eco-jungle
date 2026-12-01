# Claude setup

This folder holds the instructions and tooling that Claude Code uses when working in this repo.

- [rules/](rules/): what Claude should do and avoid, one file per area.
- [harness/](harness/): the hooks, and the description of the subagents, skills and simulation harness.

## How it is wired

Claude Code only looks in two places on its own: `CLAUDE.md` files and the `.claude/` folder. So the content lives here in `documentation/`, and small files in those two places point to it.

| What | Where the content lives | How Claude Code finds it |
|---|---|---|
| Rules for the whole repo | `rules/general.md`, `rules/typescript.md` | The root `CLAUDE.md` imports them with `@path` lines. Loaded in every session. |
| Rules for one area | `rules/simulation.md`, `game-server.md`, `economy.md`, `ai-narrator.md`, `frontend.md`, `assets.md` | A `CLAUDE.md` inside each area's folder imports the ones that apply. Loaded only when Claude works in that folder. |
| Hook scripts | `harness/hooks/*.mjs` | `.claude/settings.json` runs them by path. |
| Permissions | `.claude/settings.json` | Read directly. |
| Subagents | `.claude/agents/*.md` | Must be in `.claude/` to be discovered. Described in `harness/README.md`. |
| Skills | `.claude/skills/<name>/SKILL.md` | Must be in `.claude/` to be discovered. Described in `harness/README.md`. |

Which area file imports which rules:

| Folder | Rules it adds |
|---|---|
| `web-app/packages/sim` | simulation |
| `web-app/packages/shared` | (short notes in the file itself) |
| `web-app/packages/db` | economy |
| `web-app/tools/sim-harness` | simulation |
| `web-app/apps/game-server` | game-server, economy, ai-narrator |
| `web-app/apps/web` | frontend |
| `assets` | assets |

## Changing a rule

Edit the file in `rules/`. Keep each rule short, say why it exists, and prefer one clear rule over several overlapping ones. If two rules disagree, fix the disagreement instead of adding a third. Changes take effect in the next Claude Code session.

Names and numbers do not belong in rules. They live in [`../canon.md`](../canon.md), and the rules point there.
