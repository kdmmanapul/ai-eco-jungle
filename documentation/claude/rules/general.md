# General rules

## Canon first

`documentation/canon.md` holds every name, id, price, count and timing. Before you name a species, price an item, or pick a tick rate, look it up there.

- If canon has it, use it exactly. Asset file names, catalog ids, table names and message names all depend on these matching.
- If canon lacks it, add it to canon in the same change that introduces it.
- If a tuning run shows a canon number is wrong, change canon and the code constant together and say so in your summary.

## Build for the current phase

`documentation/product/roadmap.md` lists the phases and what each one delivers. Work on the current phase. If a task seems to need something from a later phase (for example payments, or scaling across several game servers), say so and ask before building it.

## Package boundaries

The workspace is split so the simulation stays pure and the browser stays untrusted. Keep these import rules:

| Package | May import |
|---|---|
| `packages/shared` | nothing from the workspace (only `zod`) |
| `packages/sim` | `shared` |
| `packages/db` | `shared` |
| `tools/sim-harness` | `sim`, `shared` |
| `apps/game-server` | `sim`, `shared`, `db` |
| `apps/web` | `shared`, `db` (read-only queries in server components) |

`apps/web` never imports `sim` logic to decide outcomes, and nothing imports from an app.

## Commands

Use pnpm, and run workspace commands from the repo root with `pnpm -C web-app …`. Once the workspace is scaffolded (Phase 1) these exist:

- `pnpm -C web-app typecheck`
- `pnpm -C web-app test`
- `pnpm -C web-app lint`
- `pnpm -C web-app sim:harness` (see `documentation/claude/harness/sim-harness-spec.md`)

Until then, say that a command doesn't exist yet instead of improvising a substitute.

## Before you say something is done

- Run typecheck and the tests that cover what you changed, and report what you ran and what happened. If something fails or you skipped a check, say that.
- A change to simulation rules or tuning numbers also needs a harness run; report the key numbers from it.
- A change to the ledger, predictions or drops also needs a pass by the `economy-reviewer` subagent.

## Dependencies

The stack is fixed in `documentation/architecture/tech-stack.md`. Adding a library outside it is a decision for the owner: propose it with the reason and the alternative, and wait for a yes. Small dev-only tools are fine if you mention them.

## Docs stay true

When you change behavior that a doc describes, update that doc in the same change. A new architectural decision (a new service, a new storage system, a change to the trust model) gets a short record in `documentation/architecture/adr/`.

## Product wording

This is a play-currency prediction game, and the words in the product must keep it that way. In UI text, message names, table names and identifiers, use **predict**, **stake**, **pool**, **share** and **Seeds**. Do not use "bet", "wager", "odds", "cash" or "payout". Details are in `documentation/product/economy.md`.

## Git and secrets

- Commit or push only when asked. If you are on `main`, create a branch first.
- Never commit `.env` files or keys. `.env.example` files hold names and placeholder values only.
- Do not run deploys, production migrations or anything against a non-local database unless the owner asked for that exact action.
