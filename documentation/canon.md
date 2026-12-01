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

- **Elevation is drawn as steps.** Each level raises the ground by 32px (the depth of a tile's side face), so higher ground shows as terraces with cliff faces. Rivers run one or two levels below the plateaus they cross, and fall where the ground steps down.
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

### Contenders and legacy points

12 Contenders per season, chosen at season start across species (never colonies). The winner is the last Contender alive; if several survive The Flood, the highest **legacy points** wins:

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

Not yet decided (settle before the phase that builds them): the price and effect of a vote boost, cosmetics, the newborn-naming auction, drop claim radius and unclaimed lifetime, life-stage ages and lifespans, the stages of The Flood, what each director event does in numbers, and two things tried out in the world demo: spectator reactions (five emotes) with a live watching count, and a records board (top hunter, most young, eldest). The open questions are listed in `product/game-design.md`.

## 7. Director events

Old Kapok may only pick from this list. The server enforces the limits.

- Minor: `rain-burst`, `fog-bank`, `fruit-bloom`, `spore-bloom`, `migration`, `heatwave`
- Disaster (at most 1 per real hour): `drought`, `storm`, `river-surge`
- Scheduled only, never picked: `the-flood`

Daily vote: once per in-game day the director proposes 3 events; spectators vote (1 free vote each, Seeds can boost).

## 8. Art direction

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
| Render services | `ecofight-web`, `ecofight-game`, `ecofight-db` |
| Workspace packages | `@ecofight/web`, `@ecofight/game-server`, `@ecofight/sim`, `@ecofight/shared`, `@ecofight/db`, `@ecofight/sim-harness` |
| Workspace paths | `web-app/apps/web`, `web-app/apps/game-server`, `web-app/packages/{sim,shared,db}`, `web-app/tools/sim-harness` |

Socket.IO messages:
- Client → server: `world:subscribe`, `world:view`, `creature:inspect`, `drop:place`, `prediction:place`, `vote:cast`, `sponsor:set`
- Server → client: `world:snapshot`, `world:chunk`, `world:overview`, `world:delta`, `feed:event`, `narration:line`, `market:update`, `wallet:update`, `vote:open`, `season:state`

Environment variables:

| Variable | Used by | Purpose |
|---|---|---|
| `DATABASE_URL` | both | Postgres connection string |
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
