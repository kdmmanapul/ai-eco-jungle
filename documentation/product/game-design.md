# EcoFight game design

This is the full design of the jungle and of what spectators can do to it. It explains behavior in plain words. Exact ids, counts, prices and timings come from [canon](../canon.md) and are repeated here only where the design needs them. How the simulation is coded is covered in [simulation architecture](../architecture/simulation.md).

Where this doc describes an effect that canon does not put a number on (for example how much fog cuts perception), the effect is design intent and the number is set during Phase 1 tuning. Those points are collected under [open design questions](#11-open-design-questions-for-phase-1-tuning).

## 1. The world

### Grid, terrain and elevation

The jungle is a 500 × 500 grid of tiles (the size is in [canon](../canon.md) section 2), drawn in 3D. Each tile has one terrain, one elevation level from 0 to 3, a soil fertility value and belongs to exactly one region. Tiles only describe the ground: creatures move freely across them.

| Terrain id | What it is for |
|---|---|
| `jungle-floor` | The default ground. Trees, berry bushes and bamboo grow here. |
| `grass` | Open grazing land. Easy to cross, little cover. |
| `water` | River and pools. Creatures drink at its edge. Capybaras swim; crocodiles live in it. |
| `mud` | River banks and basin floor. Slow to cross. |
| `rock` | Outcrops. Almost nothing grows. Dens and lookouts. |
| `swamp` | Wet ground. Fungi thrive; counts as water access for frogs. |

Elevation matters in three ways: moving uphill costs more, high ground gives cover from The Flood, and the water in The Flood rises one elevation level at a time. Flying creatures (`harpy-eagle`, `toucan`) ignore terrain and elevation cost.

### The six regions

| Region | Terrain and elevation | What happens there |
|---|---|---|
| Fang River (`fang-river`) | Water and mud banks, elevation 0 | Everything has to drink, so everything comes here. Crocodiles wait at the edge. The busiest kill zone in a drought. |
| Moss Hollow (`moss-hollow`) | Low, shaded jungle floor | Dense berry bushes and frogs. Rich food, poor sight lines. Pythons do well. |
| Canopy Ridge (`canopy-ridge`) | High ground, elevation 2–3, kapok trees | Eagle nests and monkey troops. The last dry land in The Flood, so the season ends here. |
| Mud Basin (`mud-basin`) | Open grass and mud | Capybara herds and tapirs graze in the open. Jaguars hunt here at night. |
| Glowcap Grove (`glowcap-grove`) | Swamp | Both fungus species concentrate here. Hurt creatures come to heal; careless ones get poisoned. |
| Stone Teeth (`stone-teeth`) | Rock outcrops | Sparse food, python dens. A refuge for creatures that can go a long time between meals. |

### Day and night

One in-game day lasts 24 real minutes, so one in-game hour is one real minute.

| Phase | In-game hours | Real length | Behavior |
|---|---|---|---|
| Dawn | 05–07 | 2 min | Day-active creatures wake and head for water. Daily markets open. |
| Day | 07–18 | 11 min | Herbivores graze, monkeys and toucans forage, eagles hunt. |
| Dusk | 18–20 | 2 min | Herds bunch up, troops return to trees. Jaguars start moving. |
| Night | 20–05 | 9 min | Most prey rests. Perception drops for day-active species. Jaguars hunt, glowcaps glow and are easier to find. |

Night is when the stealth and perception traits matter most. A resting creature recovers energy but notices threats later, which is why "will this Contender survive the night?" is a real question.

### Weather

Weather is one of five states. This doc assumes weather is tracked per region, because the `rain-totem` item makes it rain over a single region.

| State | Effect on the world |
|---|---|
| `clear` | Baseline. |
| `rain` | Temporary puddles give extra water sources. Plants and fungi grow faster. Perception falls slightly. |
| `fog` | Perception range falls sharply for everyone. Ambush hunters get closer; fleeing prey is lost sooner. |
| `storm` | Heavy rain plus danger: fliers stay grounded, most creatures seek shelter under trees, the river runs high. |
| `drought` | Puddles and small pools dry up, so the river is the only water. Thirst rises faster and plants stop growing. |

## 2. The life catalog

Starting counts are in [canon](../canon.md). A "young" creature is one that has not reached adulthood yet.

### Fauna

| Id | Group | Starts | Behavior profile |
|---|---|---|---|
| `jaguar` | predator | 4 | Solitary ambush hunter, active mostly at night. Takes capybara, tapir and monkey; also eats carcasses. Rests for a long time after a kill. |
| `python` | predator | 6 | Slow and stealthy. Waits near paths and water for frogs, toucans, young monkeys and young capybaras. Goes many days between meals. |
| `crocodile` | predator | 5 | Stays in or beside water. Attacks anything that drinks at the water's edge. Barely moves otherwise. |
| `harpy-eagle` | predator | 4 | Flies, so terrain does not slow it. Nests in kapok trees on Canopy Ridge. Takes monkeys, toucans and frogs by day. |
| `capybara` | herbivore | 40 | Lives in herds, eats grass and berry bushes, swims to escape. The staple prey: fast breeder, weak alone. |
| `tapir` | herbivore | 16 | Solitary and strong. Eats berry bushes, fig fruit and bamboo shoots. Hard to kill but breeds slowly. |
| `monkey` | omnivore | 30 | Lives in troops. Eats fig fruit, berries, ants and honey. Climbs trees to escape ground predators, which exposes it to eagles. |
| `toucan` | omnivore | 24 | Flies. Eats fig fruit, berries and insects. Spreads seeds: fruit it eats can sprout as a new plant elsewhere. |
| `frog` | insectivore | 60 | Eats ants and bees. Must stay near water or swamp. Many, small, eaten by pythons and eagles. |
| `ant-colony` | insect colony | 12 | One entity with a population number. Eats carcasses and leaf litter and enriches the soil around it. |
| `bee-swarm` | insect colony | 8 | One entity with a population number. Feeds on nectar, pollinates plants, stings whatever disturbs it. |

### Flora and fungi

| Id | Kind | Starts | Role |
|---|---|---|---|
| `kapok-tree` | tree | 120 | Shelter in storms, eagle nest sites, escape route for monkeys. Not a food source. |
| `fig-tree` | tree | 90 | Fruits in cycles. The main fruit source for tapirs, monkeys and toucans. |
| `bamboo` | plant | 200 clumps | Grows fast. Its shoots are tapir food. |
| `berry-bush` | plant | 260 | The main ground-level food for capybaras, tapirs, monkeys and toucans. |
| `glowcap` | fungus | 60 | Heals whoever eats it. Glows at night. |
| `crimson-cap` | fungus | 60 | Toxic. Creatures with low perception mistake it for food. |

### The food web

An arrow means "is eaten by".

```
grass, berry-bush ──────────────▶ capybara ─────────▶ jaguar, crocodile, python (young only)
berry-bush, fig fruit, bamboo ──▶ tapir ────────────▶ jaguar, crocodile
fig fruit, berries ─────────────▶ monkey ───────────▶ jaguar, harpy-eagle, crocodile, python (young only)
fig fruit, berries ─────────────▶ toucan ───────────▶ python, harpy-eagle
ant-colony, bee-swarm ──────────▶ frog ─────────────▶ python, harpy-eagle
ant-colony, bee-swarm (honey) ──▶ monkey, toucan
nectar from flowering plants ───▶ bee-swarm
carcasses ──────────────────────▶ jaguar, ant-colony
leaf litter ────────────────────▶ ant-colony
```

The crocodile is not tied to a prey list: it takes anything that drinks at the water's edge, predators included if they are small or weak enough.

The nutrient loop closes the system, so nothing is created from nothing:

```
plants ──▶ herbivores ──▶ predators ──▶ carcasses ──▶ ants and fungi ──▶ soil fertility ──▶ plants
```

## 3. The creature model

Every animal (not colonies, not plants) is one creature with needs, traits and a current action.

### Needs

Each need is a number from 0 to 100. This doc reads `hunger`, `thirst`, `fear` and `mateUrge` as pressures (higher means more urgent) and `energy` and `health` as reserves (higher is better).

| Need | Rises or falls when | What happens at the extreme |
|---|---|---|
| `hunger` | Rises over time, faster when moving. Falls on eating. | At 100 the creature loses health until it eats or starves. |
| `thirst` | Rises over time, faster in heat and drought. Falls on drinking. | At 100 the creature loses health until it drinks or dies. |
| `energy` | Falls with activity. Recovers when resting. | At 0 the creature must rest and cannot flee well. |
| `health` | Falls from attacks, poison, stings, starvation and thirst. Recovers slowly when fed and rested, quickly from glowcap or a first aid kit. | At 0 the creature dies. |
| `fear` | Jumps when a threat is perceived. Decays when safe. | High fear overrides everything except survival actions. |
| `mateUrge` | Rises in healthy, fed adults. Resets after mating. | Drives adults to seek a mate. |

### Traits

Traits are fixed for a creature's whole life.

| Trait | What it does |
|---|---|
| `speed` | Movement rate. Decides chases. |
| `strength` | Damage dealt and resisted. A strong tapir can injure a jaguar. |
| `perception` | How far and how reliably the creature notices food, threats and toxic food. |
| `stealth` | How close it can get, or how well it hides, before being perceived. |
| `aggression` | How readily it attacks or stands its ground instead of fleeing. |

### Actions and how one is chosen

The eight actions are `forage`, `hunt`, `flee`, `drink`, `rest`, `mate`, `flock` and `wander`.

Creatures choose with a **utility AI**: a scoring system rather than a script. Twice per second, each creature does the following.

1. It looks at what it can perceive: food, water, threats, mates and its own kind, within a range set by `perception`, the weather and the time of day.
2. It gives every action a score. The score is roughly "how badly do I need this" multiplied by "how likely is it to work from here". A thirsty creature next to water scores `drink` very high; a thirsty creature far from water scores it lower but still above `wander`.
3. Traits tilt the scores. High `aggression` raises `hunt` and lowers `flee`. Herd species score `flock` higher when alone.
4. `fear` acts as an override: once it is high enough, `flee` beats everything else.
5. The creature takes the highest-scoring action. The current action gets a small bonus so that creatures do not flip between two choices every half second.

Movement and fights then play out at the simulation rate of 10 ticks per second. The simulation uses a seeded random number generator, so the same world seed and the same inputs always give the same jungle.

### Birth, growth, aging and death

- **Birth.** Two adults of the same species with high `mateUrge` and enough health and energy mate. After a gestation period the young are born beside the mother. Litter size and gestation differ per species: capybaras breed fast, tapirs slowly.
- **Growth.** A young creature is smaller, slower and weaker, stays near its parent or group, and is on the menu for more predators (pythons only take young monkeys and capybaras). It becomes an adult after a species-specific time.
- **Aging.** Old creatures lose speed and strength gradually, which makes them the likeliest to be caught.
- **Death.** A creature dies when health reaches 0. The simulation records the cause and, where there is one, who caused it. Causes: predation, starvation, thirst, poison, stings, injury from a fight, drowning, old age.
- **Carcass.** A dead creature leaves a carcass on its tile. Jaguars and ant colonies eat it. What is left decomposes into soil fertility.

### Inheritance

A newborn's traits are a blend of its parents' traits plus a small random mutation on each trait. Over a season this lets lines drift: a fast jaguar's cubs tend to be fast. Every creature stores its parents' ids, which gives each one a family tree that spectators can browse.

## 4. Insect colonies

Simulating thousands of insects one by one would cost too much, so an `ant-colony` or a `bee-swarm` is a single entity with a position and a population number.

- The population grows when the colony is fed and shrinks when it is eaten or starved. At 0 the colony is gone.
- **Ant colonies** send foragers to nearby carcasses and leaf litter. They speed up decomposition and raise the soil fertility of the tiles around the nest.
- **Bee swarms** collect nectar from flowering plants nearby and pollinate them, which improves the next fruiting of those plants.
- Frogs, monkeys and toucans feed on colonies by reducing the population number. A monkey taking honey disturbs the swarm, and the swarm stings: the monkey loses health.
- Colonies are never Contenders.

## 5. Flora, soil and fungi

- **Soil fertility** is a number on every tile. Plants draw on it to grow; decomposition and ant colonies put it back.
- **Growth.** Each plant moves through growth stages at a rate set by its species, the fertility of its tile and the weather. Bamboo is the fastest. Trees are slow and long-lived.
- **Being eaten.** Eating removes food from a plant (berries, shoots, fruit, grass cover), not the plant itself, unless it is grazed to nothing repeatedly.
- **Fruiting.** Fig trees fruit in cycles, so fruit is plentiful in one area and absent in another. Pollination by a bee swarm improves the crop.
- **Spreading.** Toucans carry seeds: fruit eaten in one place can sprout elsewhere. Plants also spread slowly to fertile neighboring tiles.
- **Fungi.** Glowcap and crimson cap grow on fertile, wet tiles, mostly swamp, and appear around decomposing carcasses. Eating glowcap restores health. Eating crimson cap poisons the eater, which drains health until the poison wears off or a first aid kit cures it. Creatures with low `perception` cannot tell the two apart.

## 6. Seasons

A season lasts 5 real days by default (configurable from 3 to 7), which is 300 in-game days. The whole ecosystem runs the entire time; the season adds a spotlight and an ending.

### Contenders

At season start the server picks 12 Contenders from the non-colony species, spread across species, and gives each a name. A Contender is an ordinary creature with a crown icon and a public page. It gets no stat bonus.

Legacy points track how well a Contender has lived:

| Event | Legacy points |
|---|---|
| Each in-game hour survived | +1 |
| Each offspring that reaches adulthood | +25 |
| Each meal | +2 |

The season winner is the last Contender alive. If several are alive when the season ends, the one with the most legacy points wins. Since all survivors have the same hours, offspring and meals decide it.

### The Flood, step by step

The Flood is the final 6 real hours of the season (15 in-game days). It is scheduled by the server and is never picked by the director or by a vote.

1. **Warning.** Before it starts, Old Kapok announces it and the interface shows a countdown.
2. **The river rises.** The water level climbs in stages, one elevation level at a time, starting with elevation 0 around Fang River.
3. **Tiles go under.** A flooded tile becomes water. Plants on it stop producing food. Creatures that cannot swim take drowning damage until they reach dry ground; crocodiles follow the water inland.
4. **The squeeze.** Survivors of every species crowd onto shrinking high ground. Food runs short and predators and prey share the same few tiles.
5. **Last stand.** Canopy Ridge is the last dry land. The remaining Contenders end up there.
6. **Season end.** At the final moment the server names the winner, settles the `season-winner` market and publishes the season recap page.

### What carries over between seasons

| Carries over | Does not carry over |
|---|---|
| Accounts, Seeds balances and the full ledger | The world: a new map is generated from a new world seed |
| Daily claim streaks | Living creatures, colonies and plants |
| Past season pages, Contender pages and leaderboards | Sponsorships (their creatures are gone) |
| | Open markets (all are settled or refunded at season end) |

## 7. Spectator verbs

Spectators can do five things. Guests can only watch; the other four need an account. Seeds amounts and market rules are detailed in [economy](economy.md).

### Watch

- **Free camera:** pan and zoom anywhere.
- **Follow:** lock the camera to one creature.
- **Director Cam:** the camera moves on its own to the most dramatic action. It is the default for new spectators.
- Clicking a creature shows its needs, traits, age, family and recent history. A feed of events and Old Kapok's narration runs alongside.

### Predict

- Stake Seeds on an outcome in an open market. The four market types are `season-winner`, `survive-the-night`, `next-to-fall` and `population-over-under`.
- Minimum stake 10 🌱, maximum 1,000 🌱 per market. A stake cannot be withdrawn.
- When a market settles, the winners split the pool in proportion to their stakes after a 5% cut.

### Drop

Pick an item and a target tile (or a region for `rain-totem`). The item arrives in a drop crate after 10–30 real seconds.

| Item | Base price | Effect |
|---|---|---|
| `first-aid-kit` | 150 🌱 | The claimer gains 60 health and is cured of poison. |
| `water-canteen` | 60 🌱 | A temporary water source: 5 drinks, lasts 3 in-game hours. |
| `meat-cache` | 120 🌱 | 4 meat portions for carnivores and scavengers. |
| `fruit-crate` | 80 🌱 | 6 fruit portions for herbivores and omnivores. |
| `camo-paint` | 200 🌱 | The claimer gets +50% stealth for 1 in-game day. |
| `fertilizer` | 100 🌱 | A 5×5 tile area gets maximum soil fertility; plants there grow 3× faster for 1 in-game day. |
| `rain-totem` | 400 🌱 | Rain over the whole region for 6 in-game hours. One per region per in-game day. |
| `smoke-bomb` | 180 🌱 | Every creature within 6 tiles flees for 20 real seconds; ongoing hunts are cancelled. |
| `hornet-nest` | 500 🌱 | A hostile swarm in a 4-tile radius for 2 in-game hours. At most 3 per in-game day, worldwide. |

Rules:

- Any creature nearby can claim a drop. The spectator chooses where it lands, not who gets it.
- Each spectator can make 1 drop every 20 real seconds.
- Each region allows the same item again only after 30 real seconds.
- Prices rise with recent demand, up to 3× the base price.
- The feed credits the spectator when a drop is claimed.

### Vote

- Once per in-game day the director proposes 3 events from the director event list.
- Each account gets 1 free vote. Seeds can boost a vote.
- The event with the most votes happens. The server still applies the limits, so a disaster cannot be proposed within a real hour of the last one.

### Sponsor

- A spectator pins their display name to a creature. The name shows on that creature's panel and page.
- The sponsor is notified when something notable happens to the creature.
- Sponsoring gives no control and no stat change. It ends when the creature dies or the season ends.

## 8. Director events

Old Kapok acts as pacing director: every 5 real minutes Claude looks at a summary of the world and may pick an event from this fixed list. It cannot change the world any other way, and the server rejects picks that break a limit. See [AI narrator](../architecture/ai-narrator.md).

| Event id | Class | What it does to the world |
|---|---|---|
| `rain-burst` | minor | Sets one region to `rain` for a short time. |
| `fog-bank` | minor | Sets one region to `fog` for a short time. |
| `fruit-bloom` | minor | Fig trees and berry bushes in one region fruit at once, outside their normal cycle. Draws fruit eaters, and their predators, together. |
| `spore-bloom` | minor | Glowcap and crimson cap sprout in numbers in one region. More healing and more poison. |
| `migration` | minor | A herd, troop or flock leaves its region and travels to another, crossing predator territory on the way. |
| `heatwave` | minor | Thirst rises faster and daytime activity costs more energy for a while. Pushes creatures to water. |
| `drought` | disaster | Sets the weather to `drought` for a long period. The river becomes the only water. |
| `storm` | disaster | Sets the weather to `storm`. Fliers are grounded, creatures seek shelter, exposed creatures can be injured. |
| `river-surge` | disaster | Fang River briefly floods its lowest banks, then recedes. A small preview of The Flood. |
| `the-flood` | scheduled | The season finale described above. Never picked. |

Limits: at most 1 disaster per real hour.

## 9. Notable events

The simulation emits these events. They feed the spectator event feed, the narrator's digest, Director Cam's choice of what to follow, sponsor notifications and market settlement. The message format is defined in [realtime protocol](../architecture/realtime-protocol.md).

| Event | Carries |
|---|---|
| Kill | Hunter, prey, region |
| Failed hunt or narrow escape | Hunter, prey, how it ended |
| Death by another cause | Creature, cause (starvation, thirst, poison, stings, injury, drowning, old age) |
| Birth | Parents, newborns |
| Coming of age | Creature, parents |
| Poisoning and healing | Creature, source (crimson cap, glowcap, first aid kit) |
| Colony collapse or new colony | Colony, region |
| Local extinction or species low | Species, region or whole world, remaining count |
| Fruiting and bloom | Plant species, region |
| Weather change | Region, old and new state |
| Drop placed, landed, claimed, expired | Spectator, item, tile, claimer if any |
| Contender milestone | Contender, milestone (first kill, first offspring, legacy point marks, days survived) |
| Contender death | Contender, cause, remaining Contender count |
| Director event started or ended | Event id, region |
| Vote opened and decided | The 3 options, the winner |
| Market opened, locked, settled | Market id, outcome |
| Season state change | Season start, midpoint, Flood warning, Flood stage, season end, winner |

## 10. How the pieces create drama

The systems are meant to collide. A drought sends every herd to Fang River, where the crocodiles are. A spectator who staked on a capybara Contender drops a water canteen in Mud Basin so it need not go. A jaguar reaches the canteen first. That chain needs no script, only the rules above, and each link is visible in the feed.

## 11. Open design questions for Phase 1 tuning

These are settled with the simulation harness (a command-line tool that fast-forwards whole seasons across many world seeds and reports population curves). Answers go into [canon](../canon.md).

1. **Balance.** Do the starting counts stay stable for 300 in-game days across seeds? Predators are few next to their prey (70 jaguars and 70 harpy eagles on the full map), so a bad stretch can thin a species badly. Do predators need a minimum-population safeguard, and does `migration` bring in new animals from outside the map? *Answered in part (2026-12-02):* the engine sends a few newcomers to any species that falls far below its starting count, and four full-season runs kept every species alive to The Flood. Pythons were the weak species in one of them, and the 20-seed run the roadmap asks for is still to do.
2. **Life spans.** Age of adulthood, gestation, litter size and maximum age per species.
3. **Need rates.** How fast hunger, thirst and energy change per species, and the health loss at the extremes.
4. **Mutation size.** How much traits drift per generation without producing runaway creatures.
5. **Weather numbers.** Perception and growth multipliers, how long each state lasts, how often weather changes without a director event, and whether weather is per region or world-wide.
6. **Director event numbers.** Duration, strength and region targeting for each event.
7. **Flood schedule.** When each elevation level goes under within the 6 hours, and whether elevation 3 stays dry to the end.
8. **Contender selection.** The split of 12 across 9 eligible species, whether only adults qualify, and how names are generated.
9. **Who eats fungi.** Which species eat glowcap and crimson cap, and how strongly `perception` protects against the toxic one.
10. **Nectar sources.** Which plants flower for bee swarms, and how much pollination improves fruiting.
11. **Drop details.** Claim radius, how long an unclaimed item stays, whether any species ignores drops, and what the hornet swarm does in numbers.
12. **Vote details.** How long the vote stays open and what a Seeds boost costs and is worth.
13. **Sponsor limits.** How many creatures one spectator can sponsor and how many sponsors one creature can show.
14. **Carry-over.** Whether a winning Contender's line appears in the next season in some form.
