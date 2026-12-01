---
name: add-species
description: Add a new animal, insect colony, plant or fungus to the EcoFight jungle, end to end (canon, catalog, simulation behavior, art, narrator notes, balance run). Use when asked to add or introduce a species.
---

# Add a species

A species touches canon, the shared catalog, the simulation, the art and the narrator. Do the steps in order; each one depends on the one before.

## 1. Decide what it is

Settle these with the owner if they were not given: its id (kebab-case), group (predator, herbivore, omnivore, insectivore, insect colony, tree, plant, fungus), what it eats and what eats it, where it lives (regions and terrain), its starting count, and what makes it interesting to watch. A species that neither eats nor is eaten by anything already in the jungle adds nothing; find its place in the food web first.

## 2. Canon

Add it to the right table in section 4 of `documentation/canon.md`, and to the size table in section 8 if it needs a new size class. Add a short behavior profile to `documentation/product/game-design.md`.

## 3. Catalog

Add the entry to the species catalog in `web-app/packages/shared`. The `SpeciesId` type is generated from that catalog, so the build will now point at every `switch` that needs a new case. Handle each one.

## 4. Simulation

In `web-app/packages/sim`: its trait ranges, need decay rates, diet, and any behavior that differs from the generic one for its group. Prefer parameters over new code paths. Follow `documentation/claude/rules/simulation.md`. Add unit tests with fixed seeds for anything new.

## 5. Art

Use the `asset-artist` subagent to draw `assets/<fauna|flora>/<id>.svg` and add it to `assets/preview.html`.

## 6. Narrator

Add a one-line description and typical verbs for the species to the narrator's catalog text, so Old Kapok can talk about it. This text sits before the cache breakpoint, so expect one uncached call after the change.

## 7. Balance

Use the `sim-balancer` subagent (or run the harness yourself) on the standard seeds, before and after. A new species must not push an existing one to extinction, and must itself survive. Tune, update canon with the final numbers, and report the before and after figures.

## Until Phase 1 lands

Steps 3, 4 and 7 need the workspace code and the harness. If they do not exist yet, do steps 1, 2 and 5, and say clearly which steps are waiting.
