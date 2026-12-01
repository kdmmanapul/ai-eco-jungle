# EcoFight vision

This document says what EcoFight is, who it is for and what it must never become. For the rules of the world see [game design](game-design.md), for the play currency see [economy](economy.md), and for the build order see [roadmap](roadmap.md). Every name and number in these docs comes from [canon](../canon.md); if a doc and canon disagree, canon wins.

## The pitch

EcoFight is a jungle that runs by itself, all day, whether or not anyone is watching. Jaguars, pythons, capybaras, monkeys, frogs, ant colonies, fig trees and mushrooms live, hunt, grow and die on a 2.5D isometric map (flat art drawn at an angle so it reads as 3D), driven by a fast rule-based simulation. People watch it live like a nature stream. They predict what will happen using a free play currency called **Seeds** (🌱), and they drop items such as a first aid kit, a water canteen or a hornet nest onto the map to sway what happens next. Each season puts 12 named creatures, the **Contenders**, in the spotlight and ends with **The Flood**, a rising river that pushes the survivors onto the last dry ground. An ancient tree spirit called **Old Kapok** narrates.

## Terms used in these docs

| Term | Meaning |
|---|---|
| Spectator | Anyone watching. Guests can watch without an account; an account is needed to hold Seeds. |
| Seeds (🌱) | The free play currency. It cannot be bought and cannot be exchanged for money in the MVP. |
| Contender | One of 12 named creatures spotlighted each season. |
| The Flood | The season finale: the final 6 real hours, when the water rises. |
| Old Kapok | The narrator and pacing director persona: dry, warm, PG-13. Played by Claude, a large language model (LLM). |
| Drop | An item a spectator pays Seeds to send into the jungle. Any creature nearby can claim it. |
| Prediction | A stake of Seeds on an outcome. All stakes on a market form one pool that the winners split. |
| Simulation | The rule-based program that decides what every creature does. It involves no LLM. |

## Who it is for

| Audience | What they want | What EcoFight gives them |
|---|---|---|
| Nature-stream watchers | Something alive to leave on in a tab | A jungle that never pauses, with a narrator who points out what matters |
| Idle and zoo-sim fans | A system to understand and poke | Visible needs, traits and family lines; items that change outcomes |
| Prediction-game players | Being right, in public, with something at stake | Pooled predictions in Seeds, a season leaderboard, no money at risk |
| Streamers and their chats | A shared thing to react to and argue about | One world everyone sees at once, votes on events, drops that anyone in chat can make |

The first three overlap. The typical early spectator is someone who would watch a wildlife camera, likes to pick a favorite and wants a small way to act on it.

## Design pillars

These are the tests a feature has to pass. When two goals conflict, the earlier pillar wins.

1. **The jungle is truly autonomous.** Nobody scripts outcomes: not the team, not the narrator, not a spectator. Every creature acts on its own needs and traits. The director can only trigger events from a fixed list, and the server enforces the limits.
2. **Spectators nudge, they never control.** A drop is an offer to the jungle, not a command. It lands after a delay and any nearby creature can take it. The first aid kit meant for your jaguar may be claimed by a capybara.
3. **Every death and birth has a cause you can trace.** Clicking any creature shows why it is where it is: its parents, what it ate, what hurt it and what killed it. Nothing happens "because the game decided".
4. **There is always something to watch within 60 seconds of arriving.** Director Cam (the camera mode that follows the most dramatic action) is the default, and the narrator and event feed give a newcomer context straight away.
5. **Play currency only, and say so plainly.** Seeds are free to earn and worth nothing outside the product. The wording rules in [canon](../canon.md) keep the product from sounding like something it is not.
6. **Fair and checkable.** The server is the only authority, the simulation is deterministic for a given world seed, and every Seeds change is a row in a ledger.

## A first five-minute session

This is the experience the MVP has to deliver to a new spectator who arrives as a guest.

| Time | What happens |
|---|---|
| 0:00 | The page opens straight onto the live jungle in Director Cam. No signup wall. The feed shows the last few events and Old Kapok's latest line. |
| 0:30 | It is morning in the jungle. The camera is following a capybara herd coming down to drink at Fang River, where a crocodile is waiting. A crown marks a Contender in the herd. |
| 1:00 | The ambush resolves. The feed records the kill or the escape, with the creatures' names linked. Old Kapok comments. |
| 1:30 | The spectator clicks a creature and sees its needs (hunger, thirst, energy, health, fear), traits, age and family. They press Follow. |
| 2:30 | A prompt points at an open market: "Will this Contender survive the night?" Staking needs an account, so the spectator signs up and receives the 500 🌱 signup bonus. |
| 3:30 | They stake 50 🌱 and see the pool sizes update live. |
| 4:15 | Their Contender is hurt. They buy a first aid kit for 150 🌱 and pick a tile. The drop crate arrives 10–30 real seconds later. |
| 5:00 | Either their Contender claims it, or something else does. Either way the feed names the spectator and what their drop did. |

The session works because each step leads to the next without reading a manual: watch, get curious, pick a side, act, see a result with your name on it.

## What makes it shareable

- **Every creature and season has a public page.** A Contender's page shows its life story, family tree and current state. These pages are server-rendered so links show a preview image and search engines can index them.
- **Moments have names attached.** "Kira the jaguar survived night 12" is a sentence someone can post. Named Contenders and sponsored creatures turn simulation events into stories.
- **Drops credit the spectator.** When a drop changes an outcome, the feed says who sent it. People share the thing they caused.
- **One world, one timeline.** Everyone sees the same jungle at the same moment, so a streamer and their chat react together, and "did you see that" refers to something real.
- **Seasons end.** The Flood is a scheduled event people can plan to watch, and each season leaves a winner and a recap page.

## What EcoFight deliberately is not

| It is not | Because |
|---|---|
| A gambling product | The MVP has no real money anywhere. Seeds are free, cannot be bought and cannot be exchanged for anything. The product never uses the words listed in the canon wording rules. See [economy](economy.md). |
| A game where you play a creature | Nobody controls an animal. Direct control would break pillars 1 and 2 and turn a shared show into separate private games. |
| LLM-controlled animals | Creatures run on a rule-based utility AI (a scoring system that picks the most useful action). Claude only narrates and picks pacing events from a fixed list. This keeps the world fast, cheap, deterministic and fair. |
| A scripted show | No writer decides who wins. The narrator describes what the simulation did; it cannot change it. |
| A pet or collection game | Spectators sponsor creatures but do not own them. Creatures die permanently. |
| A violent spectacle for its own sake | Predation is shown the way a nature documentary shows it, in flat vector art, with PG-13 narration. |

## Success measures for the MVP

The MVP is the product at the end of Phase 4 in the [roadmap](roadmap.md): a live world, accounts, Seeds, drops, predictions, narration and full seasons. The targets below are starting targets set in this document, not canon numbers. Revisit them after the first public season.

| Area | Measure | Starting target |
|---|---|---|
| World health | Full seasons that finish with no species extinct before The Flood begins | 3 in a row |
| World health | Unplanned downtime of the jungle during a season | Under 1% of season time |
| First impression | New spectators who see a notable event (kill, birth, drop claimed, Contender milestone) within 60 seconds | 90% |
| First impression | Median length of a first session | 5 minutes or more |
| Participation | Guests who create an account | 20% |
| Participation | Account holders who place a prediction or a drop in their first session | 50% |
| Return | Account holders who come back the next day | 25% |
| Return | Spectators of one season finale who watch part of the next season | 30% |
| Sharing | Creature or season page links opened from outside the product, per season | Growing season over season |
| Economy | Seeds entering versus leaving the economy over a season | Within the band set in [economy](economy.md) |
| Cost | Narration and hosting cost per day | Known, tracked and within the owner's budget |
| Trust | Seeds ledger mismatches found by the balance check | 0 |

A season that hits the world-health and first-impression targets with a small audience matters more than a large audience on an unstable jungle. Balance comes first because everything else depends on the jungle staying interesting without help.
