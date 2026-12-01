---
name: add-drop-item
description: Add a new item that spectators can drop into the EcoFight jungle (canon, catalog, price, simulation effect, art, economy review). Use when asked to add a drop, tool, supply, hazard or sponsor gift.
---

# Add a drop item

A drop is something a spectator pays Seeds for and the simulation then applies. It crosses the economy and the simulation, so it needs both a price that makes sense and an effect that cannot break the ecosystem.

## 1. Decide what it does

Settle with the owner if not given: its id (kebab-case), what it does in one sentence, who can claim it (any creature, only carnivores, nobody because it affects an area), how long it lasts, and its base price. Compare with the existing items in section 5 of `documentation/canon.md`: a stronger effect should cost more, and anything that harms creatures needs a worldwide limit like `hornet-nest` has.

Ask of every new item: what happens if one spectator buys it as fast as the rate limit allows, for an hour? If the answer is "the season is ruined", it needs a cap, a cooldown or a higher price.

## 2. Canon and docs

Add the row to section 5 of `documentation/canon.md` with its price, effect and limits. Add it to the drops section of `documentation/product/game-design.md`.

## 3. Catalog

Add the entry to the item catalog in `web-app/packages/shared`. `ItemId` is generated from it; fix every place the build then flags.

## 4. Simulation effect

Implement the effect in `web-app/packages/sim` as the handling of a drop command for that item: what appears in the world, who can claim it, what changes, when it expires, and which events it emits (`drop-landed`, `drop-claimed`, `drop-expired`, plus anything specific). Follow `documentation/claude/rules/simulation.md`. Add tests with fixed seeds.

## 5. Purchase path

The generic drop purchase in the game server should need no change beyond the catalog entry. If the item needs a special limit (per region, worldwide per in-game day), add it on the server and to canon.

## 6. Art

Use the `asset-artist` subagent to draw `assets/items/<id>.svg` and add it to `assets/preview.html`.

## 7. Review and balance

- Run the `economy-reviewer` subagent on the change.
- Run the harness with a scripted command file that drops the item often, and check the ecosystem still passes its checks.

Report the final price and limits, what the reviewer found, and the harness result.

## Until Phase 1 lands

Steps 3, 4, 5 and 7 need the workspace code. If it does not exist yet, do steps 1, 2 and 6, and say clearly which steps are waiting.
