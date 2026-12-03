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
| `models/` | 3D model files (`.glb`) that replace the code-built models, listed in `models/manifest.js`: 9 animals (two birds also have a flying version), the bee hive, the 8 landmarks, both mushrooms and 4 pieces of clutter. Generated with Higgsfield | |
| `textures/` | Photographic pictures for the 3D view, listed in `textures/manifest.js`: six kinds of ground, bark, and one sheet of leaf cut-outs. Generated with Higgsfield | |
| `audio/` | Recorded sounds and music that replace the ones made in the browser, listed in `audio/manifest.js`: 17 sound effects and 4 music loops. Generated with ElevenLabs | |
| `world-demo/` | The scripts behind `world-demo.html`: `sim.js` (the jungle and the panels, shared by both views), `view2d.js` + `scene.js` (the 2D view), `models3d.js`, `land3d.js`, `sky3d.js` and `view3d.js` (the 3D view: the models; the ground, water and grass; the sky, weather and everything in the air; the camera, animals and frame), `show.js` (action shortcuts, the crowd, sponsoring, records) and `audio.js` (sound) | |

File names are the canon ids in kebab-case.

## Viewing the art

Open `preview.html` in a browser. It shows every asset and a small demo scene.

Run `node assets/serve.mjs` and open `http://localhost:5173/models-preview.html` to see every 3D model file as the game will use it: sized, turned and stood on the ground, with an arrow for the way it walks. Use it whenever a model is added or its line in the manifest changes.

Open `world-demo.html` for a large living world: 500 × 500 tiles with about 3,700 animals that move freely. Drag to pan, scroll or pinch to zoom, click an animal to follow it.

It is a visual prototype, not the real simulation engine. It shows what the game could look and feel like:

**Two views of the same jungle.** `world-demo.html` is the 2D isometric view. `world-demo.html?view=3d` (or the "Switch to 3D" button in the top panel) draws the same jungle, with the same panels, in full 3D with Three.js: every animal, plant, landmark and item is a model built in code in `world-demo/models3d.js`, and you can turn and tilt the camera (right-drag, Shift-drag or two fingers; Q and E turn), down to nearly level with the ground, where the horizon and the sky come into view. The 3D view loads Three.js from the internet, so it needs a connection; the 2D view does not. The owner compared the two and chose 3D for the game (ADR 0006); the 2D view stays as a reference. In 3D a tree between the camera and what it is looking at turns see-through.

**Open the 3D view through the web server** (`node assets/serve.mjs`, then `http://localhost:5173/world-demo.html?view=3d`). Opened as a double-clicked file it still works, but browsers will not load the model and texture files that way, so it falls back to the simpler code-built models and generated patterns. `&photo=0` shows that fallback on purpose.

**What the 3D view draws:**

- **Land:** the four elevation levels become rolling hills, banks and river beds. Each kind of ground is a photographic picture (leaf litter, grass, mud, rock, swamp, sand), laid at two sizes so its repeat does not show; the borders between them are ragged, steep slopes show bare earth or stone, and the ground is darker under every tree. Beyond the map's edge a sandy shelf runs into the sea.
- **Grass:** a patch of about 160,000 tufts follows the camera and bends in gusts that roll across it. Less grows under trees, almost none on mud and rock.
- **Water:** clear in the shallows, where the bed shows through, and dark in the middle; it mirrors the sky and its clouds, glints toward the sun, laps at a ragged waterline and runs white where a river drops a level. The Flood is the same water, muddier, rising over the land.
- **Trees and plants:** crowns are sprays of photographed leaves round a dark heart, lit as one soft mass, with a little light coming through from behind; trunks, limbs and roots wear bark. No two of a kind are quite the same green.
- **Animals, landmarks and props:** realistic textured models from files. A model that came as one fused piece still walks: its legs, head, tail or wings are found from where they are on its body, and the skin bends at the joints. A bird is drawn with its spread-wing model while it is in the air.
- **Sky and light:** a sun that crosses the sky, a moon and stars, clouds that drift overhead and shade the ground beneath them, real shadows near the camera, haze toward the horizon, and a camera-like exposure (bright sun and deep shade in one picture). At high detail bright things glow and the frame darkens toward its edges.
- **In the air:** fireflies at night, butterflies over the grass, pollen in the sun, leaves falling under the trees, dust behind anything that runs, spray from anything that runs through water, rain in streaks, and a rainbow when the rain stops in daylight.
- **The inset:** when a Contender is in trouble off screen (and the Director cam is off), a small second view of it opens in the corner.

### Generated files

The models, textures and sounds were generated on 2026-12-02 and then prepared for the game:

- **Models** (Higgsfield, `tripo_3d`, from a text description each): reduced to roughly half their triangles (a third for clutter) and their pictures shrunk to 256–1024 px in WebP, with `npx @gltf-transform/cli optimize <in> <out> --compress false --texture-compress webp --texture-size <n> --simplify-ratio <r>`. The 26 files came down from 31 MB to 5 MB. Not generated: `ant-colony`, `bones` and `tree-stump` (the generator failed on them twice), the trees, bamboo and bushes (drawn by the ten thousand, so they stay code-built with photographed leaves), the small flowers and reeds, and the drop items.
- **Textures** (Higgsfield, `gpt_image_2_6`): each ground picture is blended with a copy of itself shifted by half so that it repeats without a seam, evened out, and saved as JPEG; the three leaf cut-outs are trimmed, bleached nearly white (the model's colour decides the green) and packed into one sheet.
- **Sounds** (ElevenLabs: `eleven_text_to_sound_v3` for effects, `eleven_music_v2_5` for the four 90-second loops). Each was generated in four takes; the first is in `audio/`, the others are in the ElevenLabs flow they were made in.

Check the licence terms of the Higgsfield and ElevenLabs plans they were made under before the game is published.

It runs the way the online game will: the jungle advances in fixed steps, 10 a second, and each frame is drawn by sliding every animal between the last two steps. The same seed and the same commands give the same jungle whatever the frame rate. There is no pause and no fast-forward, because the jungle has one clock for everyone watching; a big moment may play in slow motion on your screen, and the time it falls behind is made up straight afterwards. What it does not do is share one jungle between browsers: each page runs its own. In the game one server runs the jungle and every spectator is sent the same thing (`documentation/architecture/realtime-protocol.md`).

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

Address options: `?view=3d` picks the 3D view (with `&turn=40` and `&tilt=35` in degrees, and `&bench=1` to show how much is being drawn); `?size=400&animals=4000&seed=3` changes the world (the default is the 500 × 500 size chosen for the game); `&hour=21`, `&weather=storm` (or `rain`, `fog`, `drought`), `&zoom=1.2`, `&at=skull-rock` (a landmark id, or `&at=640,300`), `&cam=free`, `&follow=jaguar`, `&event=the-flood`, `&skip=40` (seconds to run before the first frame), `&events=off` and `&gfx=0` (`1`, `2`: pin the detail level, which otherwise lowers itself on a slow machine) set up a particular view. `&show=cine` plays the slow-motion caption, `&show=pip` opens the inset and, in 3D, `&show=bow` shows the rainbow, `&post=0` turns off the glow and frame-edge passes and `&photo=0` draws the ground and leaves from generated patterns instead of the pictures.

## Rules

- `STYLE-GUIDE.md`: the art rules, tile geometry, SVG hygiene and the checklist for adding an asset.
- `../documentation/canon.md`: ids, sizes, ground points and the palette (section 8), and the species and item lists (sections 4 and 5). Canon wins if anything disagrees with it.
