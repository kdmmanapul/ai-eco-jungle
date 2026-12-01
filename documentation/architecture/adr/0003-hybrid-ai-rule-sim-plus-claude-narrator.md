# ADR 0003: Hybrid AI: rule-based simulation plus Claude as narrator and director

- **Date:** 2026-12-01
- **Status:** Accepted

## Context

EcoFight is described as an "autonomous AI jungle". There are roughly 200 creatures making decisions twice per second, around the clock, for seasons lasting days. Spectators stake Seeds on what happens, so outcomes must be fair, explainable and reproducible. The world must also be testable for balance before anyone watches it.

A large language model (LLM) is good at language and judgement about pacing. It is slow (seconds per call), costs money per call, is not deterministic, and can be unavailable.

## Decision

Split the "AI" into two layers with a hard boundary between them.

1. **Creatures run on a deterministic, rule-based simulation** (`@ecofight/sim`). Each creature has needs and traits, and a utility AI scores the canon actions and picks the best. No LLM is involved in any creature decision or any outcome. See [simulation.md](../simulation.md).
2. **Claude is the narrator and the pacing director only**, in the persona of Old Kapok. The narrator turns an event digest into commentary. The director picks from the fixed canon event list; the server validates every pick against limits (for example at most one disaster per real hour) and applies it as a normal simulation command. See [ai-narrator.md](../ai-narrator.md).

Claude cannot edit world state, Seeds, or markets. If Claude is unavailable, template commentary takes over and the simulation is unaffected.

## Consequences

- The world costs almost nothing to run and can be fast-forwarded headlessly: the harness simulates whole seasons across many seeds to check balance.
- Outcomes that decide predictions come from seeded rules, so they can be replayed and audited. A spectator can be shown the scores behind a creature's choice.
- AI cost is bounded and adjustable: two periodic calls, with model and interval set by environment variables.
- A Claude outage degrades the commentary, not the game.
- Creature behaviour is only as rich as the rules. Emergent drama has to come from the interaction of needs, traits, terrain, weather and drops, which puts the burden on simulation design and tuning.
- The director's reach is deliberately narrow. Surprising, bespoke events are not possible; new event types must be added to the canon list and implemented in the engine.
- Director picks are not deterministic, but they enter the simulation as logged commands, so a recorded season still replays exactly.

## Alternatives considered

- **An LLM decides for each creature.** Rejected: at 2 decisions per second for about 200 creatures this is hundreds of calls per second; cost, latency and rate limits rule it out, and outcomes would be neither reproducible nor fair to predict on.
- **An LLM decides only for the 12 Contenders.** Rejected: still breaks determinism for exactly the creatures that prediction markets are about, and gives Contenders a different "mind" from their species.
- **Rules only, no LLM.** Viable and kept as the fallback. Rejected as the main design because template commentary repeats quickly, and a narrator with a voice is a large part of what makes watching a simulation feel like a show.
- **Claude as a free-form director that edits the world.** Rejected: an unconstrained model output must never be able to change state that Seeds depend on.
