# EcoFight roadmap

The build is split into six phases, 0 to 5, plus a "later" list. Each phase has one goal, a list of what gets built and a "done when" checklist that someone can verify without asking the author. A phase is finished only when every box can be ticked.

The order is fixed by one rule: **the jungle has to be worth watching before anything is built on top of it.** So the simulation comes first and runs with no screen at all, then the picture, then the Seeds economy, then the narrator and seasons.

Background: [vision](vision.md), [game design](game-design.md), [economy](economy.md), [canon](../canon.md) and [architecture overview](../architecture/overview.md).

## Terms

| Term | Meaning |
|---|---|
| Simulation (`@ecofight/sim`) | The rule-based program that runs the jungle. Pure code: no network, no database, no clock of its own. |
| Harness (`@ecofight/sim-harness`) | A command-line tool that fast-forwards whole seasons across many world seeds with no screen and reports whether the ecosystem stayed balanced. |
| World seed | The number that world generation and all randomness start from. The same seed and the same inputs give the same jungle. |
| Game server (`ecofight-game`) | The single always-on process that runs the simulation, streams it to browsers and owns the Seeds ledger. |
| Web app (`ecofight-web`) | The Next.js site: pages, accounts and the isometric viewer. |
| Tick | One step of the simulation. There are 10 per second. |

## Summary

| Phase | Goal | Main output |
|---|---|---|
| 0 | Foundations | Docs, canon, Claude rules and harness, starter art, folder layout |
| 1 | A balanced jungle with no screen | Simulation core and the harness |
| 2 | See it live | Game server streaming, isometric spectator view, first deploy |
| 3 | Take part | Accounts, Seeds ledger, drops, predictions |
| 4 | A show with a beginning and an end | Narrator and director, seasons and Contenders, leaderboards, share pages |
| 5 | Ready for a crowd | Scaling, moderation, phone layout |
| Later | Optional | Paid drop currency, after legal review |

## Phase 0: foundations

**Goal:** everything a contributor needs to start writing code is written down, consistent and in the repository.

What gets built:

- Product docs (this folder), architecture docs, deployment notes and [canon](../canon.md).
- Claude Code setup: rules files, hooks, subagents and skills.
- Starter isometric SVG art for every tile, species, item and icon in canon, plus a preview page.
- The `web-app/` monorepo folder layout. No application code.

Done when:

- [ ] Every doc listed in the documentation index exists and its relative links resolve.
- [ ] Species ids, item ids, region ids, prices and timings match [canon](../canon.md) in every doc.
- [ ] There is one SVG per canon id for tiles (6), flora and fungi (6), fauna (11), items (9, plus `drop-crate`) and UI icons (8), and each parses as valid XML.
- [ ] The asset preview page shows every asset on an isometric grid.
- [ ] `.claude/settings.json` and `assets/brand/palette.json` parse as JSON, and every rules import in a `CLAUDE.md` points at a file that exists.
- [ ] Each hook script gives the expected result on a sample input: an edit in the simulation package containing `Math.random()` is rejected, a clean edit passes, a force-push is blocked.
- [ ] The project owner has reviewed the docs and the open questions are listed.

## Phase 1: simulation core and harness

**Goal:** a jungle that stays alive and interesting for a full season, on many world seeds, with nobody watching and nothing drawn.

What gets built:

- The workspace scaffold: pnpm, TypeScript, Vitest, Biome, Node 24.
- `@ecofight/shared`: ids, constants and message types taken from canon.
- `@ecofight/sim`: world generation from a seed (terrain, elevation, regions), the day and night cycle, weather, flora growth and soil fertility, fungi, all 11 fauna types with needs, traits and the utility AI, insect colonies, birth, inheritance, aging, death and carcasses, and the list of notable events.
- `@ecofight/sim-harness`: runs N seasons over a set of seeds at full speed, writes population curves and a balance report as JSON and CSV, and exits with an error when a balance rule is broken.
- Tuning: the starting numbers in canon are adjusted until the harness passes, and canon is updated.

Done when:

- [x] Running the same seed twice produces the identical world state at the end, checked by comparing a hash of the state.
- [x] The simulation package has no network, file, database, wall-clock or unseeded-random calls. The determinism hook and a test both enforce it.
- [ ] The harness runs a full 300-in-game-day season on at least 20 different seeds, and on every seed no species is extinct before The Flood begins. *(2026-12-02: passes on 4 seeds, about 56 minutes for the four; pythons ran low in one of them. The 20-seed run has not been done.)*
- [ ] On those runs the predator-to-prey ratio stays inside the range written in the harness spec.
- [x] One simulation tick at starting population takes, on average, well under the 100 ms that 10 ticks per second allows (measured 2026-12-02: about 0.4 to 0.5 ms). The target is written in [simulation architecture](../architecture/simulation.md) and measured by the harness.
- [ ] A season on fast-forward finishes quickly enough to run 20 seeds in a routine check. The time is recorded in the harness report.
- [ ] Each rule in [game design](game-design.md) sections 3 to 5 has at least one unit test.
- [ ] The Phase 1 open questions in [game design](game-design.md) each have an answer recorded in canon, or a note saying why it is deferred.
- [ ] The harness runs in continuous integration and fails the build when a balance rule breaks.

## Phase 2: live streaming and the spectator view

**Goal:** anyone with the link can open a browser and watch the same live jungle.

What gets built:

- `@ecofight/game-server`: runs the simulation tick loop, accepts spectators over Socket.IO, sends `world:snapshot` on join and `world:delta` updates 5 times a second, and emits `feed:event`.
- `@ecofight/db`: the Postgres schema and migrations for world snapshots. The world is saved every 30 real seconds and on shutdown, and loaded on start.
- The single-instance guard: the game server takes a database lock before it starts ticking, so two copies never run the world at once during a deploy.
- `@ecofight/web`: the isometric canvas with correct depth sorting, smooth movement between updates, the day and night overlay, weather visuals, free camera and follow camera, the creature panel, and the event feed with template text.
- The first deploy: `ecofight-web` and `ecofight-game` on Render, the database on Supabase, with health checks.

Done when:

- [ ] Two browsers on different networks show the same creatures in the same places at the same time.
- [ ] A guest reaches a moving jungle with no signup, and the first view loads in a few seconds on an ordinary laptop.
- [ ] Clicking any creature shows its live needs, traits, age and parents.
- [ ] The canvas holds a steady frame rate at starting population on a mid-range laptop.
- [ ] Restarting the game server loses at most 30 real seconds of world time, and creatures keep their ids, ages and family links.
- [ ] Deploying a new version never results in two worlds: the new instance waits for the lock, and the old one saves and releases it.
- [ ] Spectators reconnect on their own after a restart and receive a fresh snapshot.
- [ ] Every message from a browser is validated on the server, and a malformed one is rejected without affecting the world.
- [ ] The deployed jungle runs for 48 hours without a manual restart.

## Phase 3: accounts, Seeds, drops and predictions

**Goal:** spectators can hold Seeds, drop items into the jungle and predict outcomes, and every Seed is accounted for.

What gets built:

- Accounts with Better Auth. Guests can watch; an account is needed to hold Seeds. The web app issues a signed token that the game server verifies.
- The Seeds ledger, with the rules in [economy](economy.md) section 4, and `wallet:update` messages.
- Sources: signup bonus, daily claim with streak, watch-time drip.
- Drops: all 9 items, demand pricing, delivery delay, claiming, the per-spectator and per-region limits and the item caps.
- Predictions: all four market types, with lock, settle, void and refund. Full seasons arrive in Phase 4, so in this phase the server marks 12 creatures as Contenders with placeholder names so the Contender markets can run.
- Rate limiting and the basic abuse counter-measures.

Done when:

- [ ] A new account receives exactly 500 🌱 once. The daily claim and the drip give the canon amounts and stop at their caps.
- [ ] Sending the same spend request twice with the same idempotency key charges once.
- [ ] Two spends sent at the same moment cannot take a balance below zero.
- [ ] A scheduled check shows that every stored balance equals the sum of its ledger rows, and that each settled pool equals shares plus cut plus rounding remainder.
- [ ] Each of the 9 items has its canon effect in the live world, verified by a test and by eye.
- [ ] The drop price follows the canon formula and stops at 3× base. A drop refused by a limit costs nothing.
- [ ] The worked example in [economy](economy.md) section 2 is an automated test and produces the same shares.
- [ ] All four markets open, lock and settle at the canon times. The void cases refund in full.
- [ ] A market that is open during a server restart still settles correctly, once.
- [ ] No banned word from the canon wording rules appears in the interface. An automated text check enforces it.

## Phase 4: narrator, director, seasons and sharing

**Goal:** the jungle becomes a show: it has a voice, a cast, a finale and pages worth sharing. The end of this phase is the MVP.

What gets built:

- The narrator: every 60 real seconds by default the server sends a digest of notable events to Claude and receives lines in Old Kapok's voice, a headline and a camera suggestion, sent to spectators as `narration:line`.
- The director: every 5 real minutes Claude may pick from the fixed event list; the server enforces the limits.
- The fallback: template commentary when the Claude API fails or is switched off.
- Director Cam, the third camera mode.
- Seasons: season start, 12 Contenders, legacy points, the daily vote, sponsoring, The Flood, season end and the reset to a new world.
- Leaderboards for spectators and Contenders.
- Public pages for seasons and creatures, with preview images for shared links.

Done when:

- [ ] Narration lines arrive at the configured interval and refer only to events that happened.
- [ ] With the API key removed, the feed keeps running on template text and the jungle is unaffected.
- [ ] The director cannot start an event outside the list or a second disaster inside one real hour. A test tries both and both are refused.
- [ ] Narration cost per day is measured and shown on a dashboard, and changing the model is a one-line environment change.
- [ ] A full season runs on the deployed service from start to finish: 12 Contenders named, The Flood in the final 6 real hours, one winner declared, `season-winner` settled, and a new season started on a new seed.
- [ ] Legacy points for a test Contender match a hand count of its hours, meals and adult offspring.
- [ ] A vote opens once per in-game day with 3 options, each account gets 1 free vote, and the winning event happens.
- [ ] A sponsor receives a notification when their creature has a notable event.
- [ ] A shared creature or season link shows a title and preview image in a chat app, and the page loads without an account.
- [ ] A new spectator sees a notable event or a narration line within 60 seconds of arriving, measured over a day.

## Phase 5: scale, moderation and phones

**Goal:** the product holds up with a large audience, on a phone, and with strangers choosing names.

What gets built:

- Fan-out: Render Key Value with the Socket.IO adapter, so spectator connections are spread over several processes while one process still runs the world.
- (Sending each spectator only the part of the map they are looking at moved to Phase 2 when the world became 500 × 500; see ADR 0005.)
- Moderation: name filter, report button, review queue, and tools to rename, mute or suspend.
- Abuse monitoring: the multi-account and farming signals from [economy](economy.md) section 5.
- Phone layout and touch controls, plus accessibility work (keyboard use, contrast, reduced motion).
- Operations: monitoring, alerts, backups and a restore drill.

Done when:

- [ ] A load test with the target number of simultaneous spectators keeps tick time and update rate within their limits. The target number is agreed before the test.
- [ ] Data sent to one spectator stays roughly flat as total world population grows.
- [ ] A reported name can be hidden everywhere within minutes by a moderator, and a blocked name never appears publicly.
- [ ] Watching, predicting and dropping all work at phone width with touch only.
- [ ] A database backup has been restored into a test environment and the world resumed from it.
- [ ] An alert fires when the game server stops ticking, when the ledger check finds a mismatch and when narration cost passes its daily limit.

## Later

These are not scheduled.

| Item | Condition |
|---|---|
| A paid currency for drops and cosmetics | Only after a lawyer's review per country and a rethink of how drops interact with predictions. See [economy](economy.md) section 8. Predictions stay on free Seeds. |
| Cosmetics and naming a newborn by auction (Seeds sinks) | Needs moderation from Phase 5 for names. |
| More biomes, species and items | After several stable seasons. |
| Streamer tools (chat votes, overlays) | When streamers ask for them. |

## Biggest risks

| Risk | Why it matters | What reduces it |
|---|---|---|
| The ecosystem collapses or goes dull | If predators die out, or prey explodes and eats everything, there is nothing to watch, and everything else depends on it. | Phase 1 comes first and has no interface. The harness tests many seeds on every rule change. Director events such as `fruit-bloom` and `migration` act as gentle correction. Canon numbers are tuned, not guessed. |
| Simulation cost per tick | Hundreds of creatures decide twice a second and move ten times a second. If a tick takes longer than 100 ms, the world slows down for everyone. | Colonies as single entities. Decisions at 2 per second, not 10. A per-tick time budget measured by the harness. Spatial lookup so a creature only examines what is near it. Population caps as a last resort. |
| Narration cost | A call every 60 seconds, all day, on a large model adds up; the plan estimated roughly $50 a day on the default model at a faster rate, against about $1.30 on the small one. | The model and interval are environment variables. Prompt caching. Short digests. Template fallback. Narrate less often when nobody is watching. A daily cost alert. |
| A single game server | One process runs the world. If it crashes, the jungle stops; if two run, the world forks. | Snapshots every 30 real seconds and on shutdown. The database lock that allows one ticking instance. Automatic reconnect. A health check and restart by Render. Fan-out in Phase 5 moves connections, not the world, to other processes. |
| Names chosen by users | Display names appear on sponsored creatures, in the feed and on public pages. One offensive name on a shared page hurts the product. | Contender names come from the server. A filter at entry, a report button and a review queue. Names are shown publicly only after they pass. Auctioned naming waits until moderation exists. |
| The economy drifts | Seeds pile up or run dry and predictions and drops stop mattering. | The measures and dials in [economy](economy.md) section 6, reviewed every season. |
| The product is mistaken for gambling | Wrong wording or a rushed money feature creates legal and platform risk. | No real money in the MVP. The canon wording rules and an automated text check. Legal review before any paid currency. |
