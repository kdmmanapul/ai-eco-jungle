# EcoFight canon: names and numbers

This is the single source of truth for names, ids, sizes and tuning numbers. Every other doc, asset file name, rule and (later) code constant must match it. If you change something here, update the places that use it in the same change.

All numbers are **starting values**. They get tuned in Phase 1 with the simulation harness, and this file is updated when they change.

## 1. Names

| Thing | Name |
|---|---|
| Product (working title) | **EcoFight** |
| Play currency | **Seeds** (symbol 🌱, icon `ui/seed-coin.svg`) |
| Narrator and director persona | **Old Kapok**, an ancient tree spirit; dry, warm, PG-13 |
| Spotlighted creatures | **Contenders** (12 per season) |
| Season finale | **The Flood** |
| Viewers | **Spectators** (guests can watch; an account is needed to hold Seeds) |

Do not use real-money or gambling words in the product: no "bet", "wager", "odds", "cash", "payout". Say **predict**, **stake**, **pool**, **share**, **Seeds**.

## 2. World

- Grid: **500 × 500** tiles (250,000), isometric, elevation levels 0–3. Decided by the owner on 2 December 2026.
- **Free movement and placement.** Tiles describe the ground only. Creatures, plants and dropped items have continuous positions (stored as fixed-point fractions of a tile) and can be anywhere on the map. Creatures move smoothly in any direction, never tile to tile.
- **Chunks.** For the network the map is cut into **25 × 25-tile chunks** (20 × 20 = 400 chunks). A spectator is sent the chunks their screen covers, not the whole world (`architecture/adr/0005-world-size-and-view-updates.md`).
- Positions are fixed-point: **256 units per tile**. Directions are whole numbers from 0 to 1,023 (1,024 to a full turn).
- Terrain ids: `jungle-floor`, `grass`, `water`, `mud`, `rock`, `swamp`.
- Regions (each tile belongs to exactly one):

| Region id | Name | Character |
|---|---|---|
| `fang-river` | Fang River | The river that crosses the map. Water, mud banks, crocodiles. |
| `moss-hollow` | Moss Hollow | Low, shaded jungle floor. Dense berry bushes and frogs. |
| `canopy-ridge` | Canopy Ridge | High ground (elevation 2–3), kapok trees, eagle nests. The last dry land in The Flood. |
| `mud-basin` | Mud Basin | Open grass and mud. Capybara and tapir grazing land. |
| `glowcap-grove` | Glowcap Grove | Swamp and fungi. Both mushroom species concentrate here. |
| `stone-teeth` | Stone Teeth | Rock outcrops, sparse food, python dens. |

- **Elevation.** In the 3D view each level raises the ground by 0.9 of a tile, and the steps between levels are smoothed into slopes, so higher ground shows as hills and ridges; rivers run one or two levels below the plateaus they cross, in gorges, and run white where the ground drops. The shape of the hills comes from the season seed, so it is the same for every spectator. (In the 2D reference art each level is a 32px step with a cliff face.)
- **Shares of the map** are the same for every seed: about 8% water (one river from edge to edge, lakes, and watering holes everywhere), 10% rock, 12% swamp, 22% grass, mud along the banks, jungle floor for the rest; 24% of the map is at elevation 1 or higher, 12% at 2 or higher, 5% at 3.
- **Flood order.** Every land tile has a flood key, `elevation × 60 + min(steps to water, 59)`; water is 0. A tile is under water when its key is at or below the flood level, so a whole elevation level goes under, nearest the water first, before the next begins.
- Landmarks are one-off places that spectators can recognise and name. The 500 × 500 map has one of each. They are scenery: they do not change the simulation. Art is in `assets/landmarks/<id>.svg`.

| Landmark id | Names (the first is the default; the others are used when a map has several) |
|---|---|
| `old-kapok` | Old Kapok (the narrator's tree; exactly one per map, near the middle) |
| `skull-rock` | Skull Rock, Grin Rock, Hollow Eyes |
| `sunken-ruins` | Sunken Ruins, The Lost Steps, Moss Temple |
| `stone-idol` | Stone Idol, The Watcher, Old Stoneface |
| `hollow-log` | Hollow Log, The Long Bridge, Fallen Giant |
| `elder-bones` | Elder Bones, The Ribcage, Whitecage |
| `vine-arch` | Vine Arch, The Green Gate, Needle's Eye |
| `glow-pool` | Glow Pool, Lantern Spring, The Teal Well |

## 3. Time

| Setting | Value |
|---|---|
| Simulation tick | 10 per second |
| Creature decision rate (utility AI) | 2 per second |
| Network update rate | 5 per second (clients interpolate) |
| In-game day | 24 real minutes (1 in-game hour = 1 real minute) |
| Day phases (in-game hours) | dawn 05–07, day 07–18, dusk 18–20, night 20–05 |
| Season length | 5 real days by default (configurable 3–7) = 300 in-game days |
| The Flood | the final 6 real hours of the season |
| World snapshot to the database | every 30 real seconds, and on shutdown |

Weather states: `clear`, `rain`, `fog`, `storm`, `drought`.

## 4. Life catalog

Ids are also the asset file names (`assets/fauna/<id>.svg`, `assets/flora/<id>.svg`).

### Fauna

| Id | Group | Starting count | Eats | Notes |
|---|---|---|---|---|
| `jaguar` | predator | 70 | capybara, tapir, monkey, carcasses | Ambush hunter, mostly at night. |
| `python` | predator | 105 | frog, toucan, young monkey, young capybara | Slow, stealthy, long gaps between meals. |
| `crocodile` | predator | 90 | anything drinking at the water's edge | Stays in or beside water. |
| `harpy-eagle` | predator | 70 | monkey, toucan, frog | Flies: ignores terrain cost. |
| `capybara` | herbivore | 700 | grass, berry-bush | Herds. Swims. |
| `tapir` | herbivore | 280 | berry-bush, fig fruit, bamboo shoots | Solitary, strong, slow breeder. |
| `monkey` | omnivore | 530 | fig fruit, berries, ants, honey | Troops. Climbs trees to escape. |
| `toucan` | omnivore | 420 | fig fruit, berries, insects | Flies. Spreads seeds. |
| `frog` | insectivore | 1,050 | ants, bees | Needs water or swamp nearby. |
| `ant-colony` | insect colony | 210 colonies | carcasses, leaf litter | One entity with a population number. Enriches soil. |
| `bee-swarm` | insect colony | 140 swarms | nectar | One entity. Pollinates; stings when disturbed. |

### Flora and fungi

| Id | Kind | Starting count | Role |
|---|---|---|---|
| `kapok-tree` | tree | 7,300 | Shelter, eagle nests, monkey escape. |
| `fig-tree` | tree | 5,500 | Fruits in cycles: the main fruit source. |
| `bamboo` | plant | 12,200 clumps | Fast-growing, shoots are tapir food. |
| `berry-bush` | plant | 15,900 | The main ground-level food. |
| `glowcap` | fungus | 3,700 | Heals whoever eats it. Glows at night. |
| `crimson-cap` | fungus | 3,700 | Toxic. Looks tempting to creatures with low perception. |

Counts are for the 500 × 500 world: about 3,300 animals and 350 colonies (one per 68 tiles), and about 48,000 plants and fungi (one tile in five). A tile holds at most one plant or fungus, which stands anywhere inside it.

The loop: plants → herbivores → predators → carcasses → ants and fungi → soil fertility → plants.

### Creature model

- Needs (0–100): `hunger`, `thirst`, `energy`, `health`, `fear`, `mateUrge`.
- Traits (fixed per creature, inherited with small mutation): `speed`, `strength`, `perception`, `stealth`, `aggression`.
- Actions (what it has decided to do): `forage`, `hunt`, `flee`, `drink`, `rest`, `mate`, `flock`, `wander`.
- Activities (what its body is doing, which is what the renderer draws): `idle`, `walk`, `run`, `eat`, `drink`, `sleep`, `hide`, `fight`, `strike`, `swim`.
- Needs are stored as whole numbers in hundredths (0 to 10,000) and shown as 0 to 100.
- A creature is **young** until it is 15 in-game hours old (`LIFE.adultAgeTicks`).

### Tuned numbers (Phase 1)

These were set with the simulation harness. The code reads them from `TUNING` in `web-app/packages/shared/src/tuning.ts`, which also holds the smaller numbers (scores, ranges, damage) not repeated here. Change both together.

| Id | Walk / sprint (tiles per real second) | Sight (tiles) | Sprint lasts (s) | Hunger per in-game hour (points) | Thirst per hour | Looks for food at hunger | Body (points of food) | Lifespan (in-game days, ±20%) | Litter | Carries young (hours) | Hours between litters, at least | Crowded above (of its kind, within tiles) | Carrying capacity |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `jaguar` | 1.5 / 4.4 | 7 | 7 | 1.1 | 4.5 | 50 (30 at night) | 160 | 20 | 1–2 | 40 | 20 | 4 within 28 | 87 |
| `python` | 0.5 / 2.5 | 7 | 5 | 0.3 | 2.5 | 50 | 60 | 28 | 1–2 | 36 | 16 | 4 within 18 | 131 |
| `crocodile` | 0.6 / 3.4 | 4 | 3 | 0.3 | 2.0 | 50 | 140 | 32 | 1–2 | 36 | 16 | 5 within 14 | 112 |
| `harpy-eagle` | 2.6 / 6.0 | 8 | 6 | 1.7 | 4.5 | 50 | 60 | 20 | 1–2 | 40 | 20 | 4 within 30 | 87 |
| `capybara` | 1.0 / 3.3 | 6 | 12 | 8.5 | 7.5 | 48 | 120 | 14 | 2–4 | 30 | 12 | 16 within 14 | 875 |
| `tapir` | 0.9 / 3.1 | 5 | 12 | 8.5 | 7.5 | 48 | 200 | 22 | 1 | 40 | 20 | 8 within 16 | 350 |
| `monkey` | 1.4 / 3.7 | 7 | 12 | 8.5 | 7.5 | 48 | 80 | 16 | 1–2 | 30 | 14 | 12 within 12 | 662 |
| `toucan` | 2.0 / 4.6 | 7 | 12 | 7.0 | 7.0 | 48 | 40 | 12 | 2–3 | 24 | 12 | 9 within 12 | 525 |
| `frog` | 0.6 / 2.4 | 3 | 10 | 5.0 | 4.0 | 48 | 40 | 10 | 3–5 | 20 | 10 | 12 within 8 | 1,312 |

How the numbers are used:

- **Hunger and thirst** rise at the hourly rate (40% of it asleep, 60% for the young). At 100 the creature loses health instead: 2.86 times the hourly rate per hour, so a capybara starves in about 4 hours and a python in about 5 days. Health comes back at 15 points per hour when hunger and thirst are both under 70, twice that asleep.
- **Thirst** sends a creature to water at 62 (70 for the two birds). Rain takes thirst away; drought multiplies it by 1.7 and a heatwave by 1.35.
- **A meal:** a graze takes 35 points off hunger, a portion of berries, figs or bamboo 70, a bite of meat up to 40, a meal of insects up to 40. A hunter eats from its kill until it is full and leaves the rest. Jaguars and crocodiles also eat carcasses they come across, the young of every hunter eat from their mother's kills, and any hunter scavenges once its hunger passes 80.
- **Bodies are food.** A carcass holds the body value in the table and lasts 5 in-game hours. A newborn has 35% of an adult's body and grows the rest by eating; its belly holds 20 in-game hours of its own needs (40 points at most). A mother pays for each of her young out of what she eats, so pregnancy takes the hours in the table only when she is well fed.
- **Sleep.** Day animals sleep at night unless hunger is above 60 or thirst above 55, and wake at 85 or 70. The night animals (jaguar, python, crocodile, frog) doze through the day only while hunger is under 25.
- **Breeding** needs an adult female with health 60 or more and hunger 60 or less, a male within reach, no crowding (the table), and room: a species stops breeding at **125% of its starting count**, counting young not yet born. That is what the jungle can carry of the species.
- **Traits** start within 8 of the species' baseline and each newborn's are the average of its parents', plus or minus 3. Baselines for strength / stealth / aggression: jaguar 80/70/75, python 55/75/50, crocodile 85/65/80, harpy eagle 60/50/65, capybara 35/45/20, tapir 75/40/55, monkey 35/50/35, toucan 20/45/20, frog 10/55/10. Speed and perception start at 50 for all.
- **A strike** kills 62% of the time, wounds (40 health) 23%, and misses the rest; each point of strength the hunter has over its prey adds 0.3% to the kill, catching prey asleep or busy adds 15%, a young hunter loses 20%. A tapir that sees it coming throws the hunter off 20% of the time and costs it 30 health.
- **The python and the crocodile ambush:** they lie still (and are then noticed only from under a tile away), strike at what comes within 1.5 tiles or is asleep or busy within reach, and go looking for prey only when hunger passes 60 (a pregnant one, feeding her young, is soon that hungry). The crocodile also takes any creature of strength 40 or less that drinks, swims or stands on the bank within 4.5 tiles.
- **Rivals:** grown jaguars and crocodiles of the same sex that meet within 2.2 tiles fight now and then; the loser takes 28 health and runs.
- **Plants:** a berry bush carries 2 portions and grows one back in about 14 in-game hours; bamboo 2 portions, 8 hours; a fig tree 3 portions, all back at once about 30 hours after the last is eaten; a glowcap or crimson cap 1 portion, 24 hours. Grass carries 2 grazes per tile and has a 6% chance per hour of growing one back. Rich soil is quicker (fertilized soil three times), rain 2.5 times quicker, drought half as quick. A kapok is never food.
- **Fungi:** a glowcap gives back 50 health and cures poison; the hurt (health under 60) and the poisoned look for one within 4 tiles. A crimson cap takes 62.5 health over 2.5 in-game hours; each hungry decision a walking plant eater of average perception is tempted with a chance of 1.2% (6% in a spore bloom), nothing at perception 100.
- **Colonies:** an ant colony starts at 3,000 insects and tops out at 5,000, a bee swarm 2,400 and 4,000; 15% of the top is the nest, which nothing can eat. A frog takes up to 200 insects (40 points) from the nearest colony within 30 tiles. Ants carry off carcasses within 6 tiles and enrich the soil 2 tiles around the nest; bees do better near plants in fruit and bring forward the regrowth of bare plants within 2 tiles. A honey thief is stung for 8 health.
- **The safety net:** once an in-game day, a species below 15% of its starting count is sent up to 6 newcomers at the edge of the map (one new colony for the insects), reported as a `newcomers-arrived` event. It is there for the live show; the harness counts any use of it as an extinction.

### Contenders and legacy points

12 Contenders per season, chosen at season start from the grown animals (never colonies): one jaguar, python, crocodile, harpy eagle, toucan and frog, and two each of capybara, tapir and monkey. A Contender gets no stat bonus, but does not die of old age during its season. Names come from a list per species, starting at a place the seed picks: jaguar Kira, Onyx, Sable; python Sombra, Coil, Vine; crocodile Old Snap, Gravel, Mudjaw; harpy eagle Zephyr, Talon, Gale; capybara Biscuit, Mossy, Pebble, Dumpling; tapir Tank, Dozer, Bramble, Juniper; monkey Pip, Mango, Fidget, Coco; toucan Beaky, Kiwi, Papaya; frog Hopper, Blip, Puddle.

The winner is the last Contender alive; if several survive The Flood, the highest **legacy points** wins (ties go to the earlier in the lineup; if none survives, the last to fall wins):

- +1 per in-game hour survived
- +25 per offspring that reaches adulthood
- +2 per meal

## 5. Drop items

Ids are also the asset file names (`assets/items/<id>.svg`). `drop-crate` is the delivery container sprite, not an item.

| Id | Base price (Seeds) | Effect |
|---|---|---|
| `first-aid-kit` | 150 | The creature that claims it gains 60 health and is cured of poison. |
| `water-canteen` | 60 | A temporary water source: 5 drinks, lasts 3 in-game hours. |
| `meat-cache` | 120 | 4 meat portions for carnivores and scavengers. |
| `fruit-crate` | 80 | 6 fruit portions for herbivores and omnivores. |
| `camo-paint` | 200 | The claimer gets +50% stealth for 1 in-game day. |
| `fertilizer` | 100 | A 5×5 tile area gets maximum soil fertility; plants there grow 3× faster for 1 in-game day. |
| `rain-totem` | 400 | Rain over the whole region for 6 in-game hours. One per region per in-game day. |
| `smoke-bomb` | 180 | Every creature within 6 tiles flees for 20 real seconds; ongoing hunts are cancelled. |
| `hornet-nest` | 500 | A hostile swarm in a 4-tile radius for 2 in-game hours. At most 3 per in-game day, worldwide. |

Drop rules:
- Delivery delay: 10–30 real seconds. Any creature nearby can claim it.
- Price: `base × (1 + 0.15 × purchases of that item in the last 10 real minutes)`, capped at 3× base.
- Per spectator: 1 drop every 20 real seconds.
- Per region: 30 real seconds between drops of the same item.
- A creature notices a landed drop it has a use for within 9 tiles and claims it from 0.6 tiles. Unclaimed, a drop lasts 6 in-game hours (the canteen 3). Hunters want meat, plant eaters fruit (both when hunger is above 25), the thirsty the canteen (thirst above 35), the hurt or poisoned the first aid kit (health under 80), and anyone not already painted the camo paint. A portion of meat or fruit takes 70 points off hunger.
- Smoke lasts 20 real seconds and also calls off hunts within 9 tiles. Hornets take 3 health per real second from anything in the swarm and drive it out.

## 6. Economy (free Seeds only in the MVP)

| Setting | Value |
|---|---|
| Signup bonus | 500 Seeds |
| Daily claim | 100, plus 10 per streak day (bonus capped at +100) |
| Watch-time drip | 5 Seeds per 5 active minutes, capped at 100 per day |
| Prediction stake | minimum 10, maximum 1,000 per market |
| Prediction cut | 5% of each pool is removed from the economy |

Prediction markets (parimutuel: all stakes form one pool, winners split it in proportion to their stake after the cut):

| Market id | Opens | Locks | Settles |
|---|---|---|---|
| `season-winner` | season start | season midpoint | season end |
| `survive-the-night` | dawn | dusk | next dawn |
| `next-to-fall` | after each Contender death | 2 in-game hours later | the next Contender death |
| `population-over-under` | dawn | midday | next dawn |

Rules that go with the numbers above:

- **Whole Seeds only.** Prediction shares round down and the remainder is removed with the cut. Drop prices round up.
- **Daily claim.** Day 1 pays 100, day 2 pays 110, and so on up to 200 from day 11. Missing a day resets the streak.
- **Stakes.** The 1,000 maximum is per spectator per market. A stake cannot be withdrawn.
- **Voided markets.** A market that cannot be decided, has only one side staked, or has no stake on the winning option is voided and every stake is returned in full, with no cut.
- **Market timing.** "Dawn" means 05:00 and "dusk" means 18:00 in-game. The first `next-to-fall` market of a season opens at season start.
- **Drop demand.** "Purchases in the last 10 real minutes" is counted worldwide, so the 3× cap is reached at 14 purchases.
- **Drop targets.** `rain-totem` targets a region. Every other item targets a point on the map (any position, not a tile).
- **Accounts.** Staking, dropping, voting and sponsoring need an account. Sponsoring is free and ends when the creature dies or the season ends.
- **Needs.** `hunger`, `thirst`, `fear` and `mateUrge` are pressures (100 is most urgent). `energy` and `health` are reserves (0 is worst).

Starting values chosen when the server was built (2026-12-03), open to change:

- **Vote boost.** A ballot may add extra votes at 25 Seeds each, up to 250 Seeds (10 extra votes). The daily vote opens at dawn and closes 6 in-game hours later.
- **Sponsoring.** One creature per spectator at a time.
- **Population market.** One species a day, taking turns through the nine animal species; the line is the count at dawn plus one half.

Not yet decided (settle before the phase that builds them): cosmetics, the newborn-naming auction, whether a winner's line carries into the next season, and two things tried out in the world demo: spectator reactions (five emotes) with a live watching count, and a records board (top hunter, most young, eldest). The open questions of `product/game-design.md` section 11 that Phase 1 settled are answered in sections 2, 3, 4, 5 and 7 of this file; its questions 12 to 14 (votes, sponsor limits, carry-over) wait for Phases 3 and 4.

## 7. Director events

Old Kapok may only pick from this list. The server enforces the limits.

- Minor: `rain-burst`, `fog-bank`, `fruit-bloom`, `spore-bloom`, `migration`, `heatwave`
- Disaster (at most 1 per real hour): `drought`, `storm`, `river-surge`
- Scheduled only, never picked: `the-flood`

Daily vote: once per in-game day the director proposes 3 events; spectators vote (1 free vote each, Seeds can boost).

What each event does (the simulation picks the region for the one-region events):

| Event | Effect |
|---|---|
| `rain-burst` | Rain over one region for 4 in-game hours. |
| `fog-bank` | Fog over one region for 5 hours: everything sees half as far. |
| `fruit-bloom` | Every fig tree and berry bush in one region is ripe at once, and for 6 hours unborn young there grow twice as fast. |
| `spore-bloom` | Every glowcap and crimson cap in one region is up at once; for 6 hours crimson caps tempt five times as often and the hurt look for glowcaps within 7 tiles. |
| `migration` | Three herds of the prey species furthest below its starting count walk in at the edge of the map. |
| `heatwave` | For 6 hours thirst rises 1.35 times as fast everywhere and sprinting by day costs half as much energy again. |
| `drought` | Drought over every region for 24 hours. |
| `storm` | Storm over every region for 5 hours: lightning every 2 to 6 real seconds somewhere, which takes 25 health from what it hits and scatters everything within 5 tiles; fliers move at half speed. |
| `river-surge` | The water rises 3 flood levels over 1 real minute, holds for 3 minutes, and goes back in 36 seconds. Only the lowest banks go under. |
| `the-flood` | The finale. It rises for the first 60% of its 6 real hours to the level that leaves 2% of the land dry, holds for 30%, and recedes in the last 10%; the season ends when the water is back. Land animals that stay in the water more than 3 seconds lose 3 health a tick. |

Weather also turns by itself: each in-game hour a clear region has a 4.5% chance of rain (65%) or fog (35%) for 2 to 6 hours. Storm and drought only come from the director.

## 8. Art direction

The jungle is drawn in **full 3D** (ADR 0006). The 2D art below is used in the interface and is the reference for how each thing should look; the 3D models follow the same palette and ids.

### 3D models

- One model per canon id: the 11 fauna, the 6 flora and fungi, the 14 decor pieces, the 8 landmarks, the 9 items and `drop-crate`. Trees also have a simpler far-away model (`kapok-tree-far`, `fig-tree-far`).
- Style: realistic. Animals, landmarks and props are textured models; the land is photographic ground, grass that moves in the wind, clear water and tree crowns of photographed leaves. The owner chose this over the first low-poly look on 2026-12-02. A thing without a model file falls back to a code-built low-poly shape in palette colors.
- Files: models in `assets/models/`, ground, bark and leaf pictures in `assets/textures/`, each listed in its `manifest.js`. A bird has a second model, `<id>-flying`, used while it is in the air.
- Conventions: y is up; the model stands on y = 0 at the origin; animals face +X; one unit is one tile. A capybara is about 0.7 long, a kapok tree about 2.8 tall, a landmark about 2.5 across.
- Sources: built in code (`assets/world-demo/models3d.js`) or a `.glb` file listed in `assets/models/manifest.js`, which replaces the code-built one.
- Animal parts that move are labelled 1–4 legs, 5 head, 6 tail, 7 jaw, 8–9 wings; the python's body is labelled along its length. In a model file the pieces are named instead: `leg_fl`, `leg_fr`, `leg_bl`, `leg_br`, `head`, `tail`, `jaw`, `wing_l`, `wing_r`, each with its origin at its joint.

### Sound

Sounds are made in the browser unless a recording is listed in `assets/audio/manifest.js`. Sound names: `hit`, `whiff`, `roar`, `growl`, `screech`, `squeak`, `splash`, `thunder`, `rumble`, `thud`, `whistle`, `chime`, `sting`, `fanfare`, `chirp`, `cricket`, `croak`. Music moods: `day`, `night`, `storm`, `flood`.

### 2D art


Style: flat vector, 2.5D isometric, light from the top-left. Two or three tones per surface, no photographic gradients. Outlines are a darker tone of the same hue (1.5–2px), never pure black. Creatures and items sit on a soft ground shadow: an ellipse filled `#12181B` at 25% opacity.

### Palette (`assets/brand/palette.json` carries the same values)

| Token | Hex | Use |
|---|---|---|
| `canopy-900` | `#0F2A1D` | Deepest green, dark UI background |
| `canopy-700` | `#1F4D33` | Tree shadow side |
| `canopy-500` | `#2F7D4F` | Main foliage |
| `leaf-400` | `#58B368` | Foliage light side, grass |
| `leaf-300` | `#8FD694` | Highlights |
| `moss-500` | `#7A9A3A` | Jungle floor, moss |
| `soil-800` | `#3B2A1E` | Dark earth, trunks in shadow |
| `soil-600` | `#6B4A32` | Earth, trunks |
| `soil-400` | `#9C7350` | Mud light side |
| `sand-300` | `#D9C08A` | Riverbank, fur highlights |
| `water-700` | `#145C73` | Deep water |
| `water-500` | `#2396B0` | Water |
| `water-300` | `#7FD1DE` | Water highlights |
| `rock-700` | `#4A4F57` | Rock shadow |
| `rock-500` | `#7B828C` | Rock |
| `rock-300` | `#B3B9C2` | Rock light side |
| `swamp-600` | `#4B5D3A` | Swamp |
| `swamp-400` | `#76875A` | Swamp light side |
| `ember-500` | `#E4572E` | Danger, predator accents |
| `amber-400` | `#F5B841` | Seeds, highlights, Contender crown |
| `glow-400` | `#5CE1C6` | Glowcap, healing |
| `crimson-500` | `#C8324B` | Toxic, damage |
| `bone-100` | `#F4EFE3` | Light UI, teeth, eyes |
| `ink-900` | `#12181B` | Text, shadows, pupils |
| `night-800` | `#1B2440` | Night overlay |

### Asset sizes

| Kind | `viewBox` | Ground point (where it touches the tile) |
|---|---|---|
| Tile | `0 0 128 96` | top diamond centre (64, 32) |
| Tree (`kapok-tree`, `fig-tree`) | `0 0 128 192` | (64, 176) |
| Small flora (`bamboo`, `berry-bush`, `glowcap`, `crimson-cap`) | `0 0 64 64` | (32, 56) |
| Large fauna (jaguar, python, crocodile, harpy-eagle, capybara, tapir, monkey) | `0 0 96 96` | (48, 84) |
| Small fauna (toucan, frog, ant-colony, bee-swarm) | `0 0 64 64` | (32, 56) |
| Item and `drop-crate` | `0 0 64 64` | (32, 56) |
| Decor (`assets/decor/`) | `0 0 64 64` | (32, 56) |
| Landmark (`assets/landmarks/`) | `0 0 256 288` | (128, 248) |
| UI icon | `0 0 32 32` | none |
| `brand/logo.svg` | `0 0 480 120` | none |
| `brand/logo-mark.svg` | `0 0 128 128` | none |

Tile geometry: top diamond `(64,0) (128,32) (64,64) (0,32)`; left face `(0,32) (64,64) (64,96) (0,64)`; right face `(128,32) (64,64) (64,96) (128,64)`. The left face is the mid tone, the right face the darkest.

Creatures face **south-east** (toward the lower right) in a three-quarter view. The renderer mirrors them for the other direction.

Scenery art (visual only, no simulation role):

- **Tile variants:** `assets/tiles/<terrain id>-2.svg` and `-3.svg` use the same geometry as the base tile with different surface detail. The renderer picks one per tile from the tile's position. Current variants: `grass-2`, `grass-3`, `jungle-floor-2`, `jungle-floor-3`, `mud-2`, `rock-2`, `swamp-2`, `water-2`.
- **Decor ids:** `flowers-amber`, `flowers-bone`, `flowers-ember`, `fern`, `tall-grass`, `pebbles`, `mossy-stone`, `fallen-log`, `tree-stump`, `reeds`, `lily-pad`, `bones`, `termite-mound`, `driftwood`. `lily-pad` lies flat on water and has no ground shadow.
- **Creature poses:** `assets/fauna/<species id>-<pose>.svg`, with the same `viewBox`, ground point, proportions and colors as the base file, which is the standing pose. Walking species (`jaguar`, `python`, `crocodile`, `capybara`, `tapir`, `monkey`, `frog`) have `step` (the second walk frame), `sleep` and `eat` (head down, or jaws open for a hunter's strike). Birds (`harpy-eagle`, `toucan`) have `fly-up`, `fly-down` and `sleep`. Colonies have no poses.

UI icon ids: `seed-coin`, `health`, `hunger`, `thirst`, `energy`, `fear`, `map-pin`, `crown`.

## 9. System names

| Thing | Name |
|---|---|
| Render services | `ecofight-web`, `ecofight-game` |
| Database | `ecofight-db`: a Supabase project (production), another for development ([ADR 0007](architecture/adr/0007-database-on-supabase.md)) |
| Workspace packages | `@ecofight/web`, `@ecofight/game-server`, `@ecofight/sim`, `@ecofight/shared`, `@ecofight/db`, `@ecofight/sim-harness` |
| Workspace paths | `web-app/apps/web`, `web-app/apps/game-server`, `web-app/packages/{sim,shared,db}`, `web-app/tools/sim-harness` |

Socket.IO messages:
- Client → server: `world:subscribe`, `world:view`, `creature:inspect`, `drop:place`, `prediction:place`, `vote:cast`, `sponsor:set`
- Server → client: `world:snapshot`, `world:chunk`, `world:overview`, `world:delta`, `feed:event`, `narration:line`, `market:update`, `wallet:update`, `vote:open`, `season:state`

Environment variables:

| Variable | Used by | Purpose |
|---|---|---|
| `DATABASE_URL` | both | Postgres connection string |
| `DATABASE_CA_CERT` | both | The database server's root certificate (PEM), to verify TLS |
| `NEXT_PUBLIC_GAME_WS_URL` | web | Public address of the game server |
| `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` | web | Auth |
| `GAME_JWKS_URL` | game | Where the game server fetches the web app's public keys to verify game tokens |
| `WEB_ORIGIN` | game | Allowed browser origin |
| `ANTHROPIC_API_KEY` | game | Claude API |
| `NARRATOR_MODEL` | game | Defaults to `claude-opus-5-5` |
| `NARRATOR_INTERVAL_SECONDS` | game | Defaults to 60 |
| `DIRECTOR_INTERVAL_SECONDS` | game | Defaults to 300 |
| `WORLD_SEED` | game | Seed for the season's world generation |
| `WORLD_SIZE` | game | Tiles per side. Defaults to 500; a smaller value is for local work only |
| `SEASON_LENGTH_HOURS` | game | Defaults to 120 |
| `PORT`, `NODE_ENV` | both | Standard |
