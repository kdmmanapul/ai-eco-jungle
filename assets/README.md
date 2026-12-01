# EcoFight assets

The source art for EcoFight: hand-written SVG for the isometric jungle, its creatures, the drop items, the UI icons and the brand.

`assets/` is the **source of truth** for art. In Phase 2 a sync script copies this folder into the web app's public folder; never edit or add art there by hand.

## Folder map

| Folder | Contents | `viewBox` |
|---|---|---|
| `brand/` | `logo.svg`, `logo-mark.svg`, and `palette.json` (machine-readable palette) | `0 0 480 120`, `0 0 128 128` |
| `tiles/` | Terrain tiles: `jungle-floor`, `grass`, `water`, `mud`, `rock`, `swamp`, plus look-alike variants (`grass-2`, `grass-3`, ...) that break up repetition | `0 0 128 96` |
| `flora/` | Trees `kapok-tree`, `fig-tree`; small flora `bamboo`, `berry-bush`, `glowcap`, `crimson-cap` | `0 0 128 192`; `0 0 64 64` |
| `fauna/` | One sprite per species id in canon section 4, plus its poses (`jaguar-step`, `jaguar-sleep`, `jaguar-eat`, `toucan-fly-up`, ...) | `0 0 96 96` (large), `0 0 64 64` (small) |
| `decor/` | Ground clutter with no role in the simulation: flowers, ferns, stones, logs, reeds, lily pads, bones | `0 0 64 64` |
| `landmarks/` | Large one-off places: `old-kapok`, `skull-rock`, `sunken-ruins`, `stone-idol`, `hollow-log`, `elder-bones`, `vine-arch`, `glow-pool` | `0 0 256 288` |
| `items/` | One sprite per drop item id in canon section 5, plus `drop-crate` | `0 0 64 64` |
| `ui/` | Icons: `seed-coin`, `health`, `hunger`, `thirst`, `energy`, `fear`, `map-pin`, `crown` | `0 0 32 32` |
| `world-demo/` | The scripts behind `world-demo.html`: `scene.js` (everything drawn), `show.js` (action shortcuts, the crowd, sponsoring, records) and `audio.js` (sound) | |

File names are the canon ids in kebab-case.

## Viewing the art

Open `preview.html` in a browser. It shows every asset and a small demo scene.

Open `world-demo.html` for a large living world: 1280 × 1280 tiles with about 24,000 animals that move freely. Drag to pan, scroll or pinch to zoom, click an animal to follow it.

It is a visual prototype, not the real simulation engine. It shows what the game could look and feel like:

It runs the way the online game will: the jungle advances in fixed steps, 10 a second, and each frame is drawn by sliding every animal between the last two steps. The same seed and the same commands give the same jungle whatever the frame rate. What it does not do is share one jungle between browsers: each page runs its own. In the game one server runs the jungle and every spectator is sent the same thing (`documentation/architecture/realtime-protocol.md`).

- **Ground:** terraces and cliffs from the elevation levels, rivers in gorges with waterfalls, blended borders between terrains, foam and sand at the water's edge, tile variants, decor and named landmarks.
- **Animals:** walk, flight, sleep and eat poses, a pounce on the strike, a tumble on death, swimming, dust and footprints; herds that panic together, young that follow a parent, rival fights, monkeys escaping up trees.
- **Light and weather:** shadows that swing and lengthen through the day, sunrise and sunset color, a dark night with glowing mushrooms, fireflies and eye shine, drifting cloud shadows, fog, rain with ripples, lightning.
- **Ambient life:** swaying plants, falling leaves, butterflies, jumping fish, flocks passing overhead, ants and bees.
- **The show:** 12 Contenders, Old Kapok's feed (templates here; the real game uses Claude), jungle events including The Flood, drops, one prediction pool, a Director cam, slow motion with a caption on the big moments, and an inset view for big moments that happen off screen.
- **Sound:** ambience and event sounds made in the browser; press the Sound button to turn it on.
- **Getting to the action:** the bar at the bottom lists the three liveliest things happening. `Space` jumps to the first (press again for the next), `1` to `3` pick one, and arrows at the edge of the screen point to action that is off screen.
- **The crowd:** a watching count, reactions drifting up and drops sent toward Contenders. These spectators are made up in the demo; in the game they are real.
- **Sponsoring and records:** sponsor the animal you are watching to get its news in the feed, and see the top hunter, the biggest family and the eldest animal.

Only the feed and the map start open; every other panel is a chip that opens with one click, and `H` hides them all. Times are shortened (an in-game day is 4 minutes; a drop lands in 6 seconds) so things happen while you watch.

Address options: `?size=400&animals=4000&seed=3` changes the world; `&hour=21`, `&weather=storm` (or `rain`, `fog`, `drought`), `&zoom=1.2`, `&at=skull-rock` (a landmark id, or `&at=640,300`), `&cam=free`, `&follow=jaguar`, `&event=the-flood`, `&skip=40` (seconds to run before the first frame), `&speed=16`, `&events=off` and `&gfx=0` (`1`, `2`: pin the detail level, which otherwise lowers itself on a slow machine) set up a particular view.

## Rules

- `STYLE-GUIDE.md`: the art rules, tile geometry, SVG hygiene and the checklist for adding an asset.
- `../documentation/canon.md`: ids, sizes, ground points and the palette (section 8), and the species and item lists (sections 4 and 5). Canon wins if anything disagrees with it.
