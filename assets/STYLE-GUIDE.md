# EcoFight art style guide

Rules for anyone (person or AI agent) adding or changing art in `assets/`. Names, ids, sizes and colors come from `documentation/canon.md` section 8. If this guide and canon disagree, canon wins and this guide gets fixed.

## The look

Flat vector art in a 2.5D isometric view: a storybook jungle, charming rather than realistic. Every surface is built from two or three flat tones (a base, a lit side, a shadow side). There are no photographic gradients, textures or blur. A clear silhouette matters more than detail: each asset must be recognisable at its intended size on screen.

## Light

Light comes from the **top-left**.

- Lit sides face up and left. Highlights sit on the upper-left of a form.
- Shadow sides face down and right. Undersides are dark.
- On a tile, the top face is the lightest, the left face is the mid tone, the right face is the darkest.

## Tones and outlines

- Two or three tones per surface. Build the lighter and darker tones by layering palette colors with `opacity` / `fill-opacity` (for example `ink-900` at 30–45% over a color for its shadow, `bone-100` at 60–85% for a glint). Do not invent new hex codes.
- Outlines are a **darker tone of the same hue**, 1.5–2px at the asset's native size (a little thinner on tiny details, up to 3px on the logo mark). Never pure black.
- Usual outline pairs: greens → `canopy-700`; browns → `soil-800`; `amber-400` → `soil-600`; blues → `water-700` (or `night-800` for berries); `glow-400` → `water-700`; rock → `rock-700`; `bone-100` → `soil-400`.
- When no darker palette tone of that hue exists (`crimson-500`, `ember-500`): draw the shape with a stroke of its own color, then draw the same path again with `fill="none"` and a stroke of `ink-900` at 45% opacity. See `ui/health.svg`.
- Tiles have no outline on their outer edges, so they join without seams.

## Ground shadow

Everything that stands on a tile (flora, fauna, items, `drop-crate`) sits on a soft ground shadow: an ellipse filled `#12181B` at 25% opacity, centred on the ground point, about twice as wide as it is tall, and roughly as wide as the object's footprint. It is the first shape in the file. UI icons, tiles and logos have no ground shadow.

## Palette

`assets/brand/palette.json` is the machine-readable copy of this table. Use only these values.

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

Color carries meaning, so keep it consistent: `glow-400` means healing, `crimson-500` means toxic or damage, `ember-500` means danger, `amber-400` means Seeds and Contenders.

## Sizes and ground points

The renderer places sprites using these numbers. The ground point is the pixel in the `viewBox` that touches the centre of the tile's top face.

| Kind | `viewBox` | Ground point |
|---|---|---|
| Tile | `0 0 128 96` | top diamond centre (64, 32) |
| Tree (`kapok-tree`, `fig-tree`) | `0 0 128 192` | (64, 176) |
| Small flora (`bamboo`, `berry-bush`, `glowcap`, `crimson-cap`) | `0 0 64 64` | (32, 56) |
| Large fauna (`jaguar`, `python`, `crocodile`, `harpy-eagle`, `capybara`, `tapir`, `monkey`) | `0 0 96 96` | (48, 84) |
| Small fauna (`toucan`, `frog`, `ant-colony`, `bee-swarm`) | `0 0 64 64` | (32, 56) |
| Item and `drop-crate` | `0 0 64 64` | (32, 56) |
| Decor (`decor/`) | `0 0 64 64` | (32, 56) |
| Landmark (`landmarks/`) | `0 0 256 288` | (128, 248) |
| UI icon | `0 0 32 32` | none |
| `brand/logo.svg` | `0 0 480 120` | none |
| `brand/logo-mark.svg` | `0 0 128 128` | none |

The base of a trunk, stem, or pair of feet is centred on the ground point. Leave a pixel or two of margin inside the `viewBox`; nothing may be clipped.

## Tile geometry

Every tile uses exactly these vertices:

| Face | Points | Tone |
|---|---|---|
| Top diamond | `(64,0) (128,32) (64,64) (0,32)` | lightest |
| Left face | `(0,32) (64,64) (64,96) (0,64)` | mid |
| Right face | `(128,32) (64,64) (64,96) (128,64)` | darkest |

The top diamond is 128 wide and 64 tall (2:1). The side faces are 32 deep.

### How tiles stack

The tile at column `c`, row `r` is drawn with its top-left corner at:

```
screen x = (c − r) × 64
screen y = (c + r) × 32
```

Tiles and everything standing on them are drawn **back to front, ordered by `c + r`** (small sums first). A tile in front covers the side faces of the tiles behind it, so side faces only show at the front edge of the map and where the ground steps down. A thing standing on a tile is drawn so that its ground point lands on the tile's diamond centre, that is at `(tile x + 64, tile y + 32)`.

What this means for drawing tiles:

- **The top face must tile seamlessly.** Fill the whole diamond with one flat base color. Keep all surface detail inside the diamond and away from its edges: as a rule, a detail at (x, y) should satisfy `|x − 64| / 64 + |y − 32| / 32 ≤ 0.8`.
- No outline or rim on the diamond's edges. Rim highlights and overhanging lips go on the side faces, where they only show at a drop.
- Anything drawn on a side face that reaches the face's left or right edge (strata lines, lip height) must meet the edge at the same height on both sides, so it carries on across the neighbouring tile. In the current tiles the lip is 8px deep at both edges.
- `water` has earth side faces with a band of water at the top, so it reads as a water-filled bank.

## Facing

Creatures face **south-east** (toward the lower right of the screen) in a three-quarter view. The renderer mirrors the sprite for the other direction, so never draw a mirrored variant, and keep the light on the top-left of the unmirrored sprite. Flora, items and tiles have no facing.

## Scenery and poses

These exist to stop the jungle looking like wallpaper and to make the animals move. The ids are listed in canon section 8.

- **Tile variants** (`tiles/<terrain>-2.svg`, `-3.svg`): the same three faces, the same base fills and the side faces copied exactly from the base tile; only the detail on the top face differs. The renderer mixes base and variants at random, so a variant must join the base tile without a seam.
- **Decor** (`decor/`): small ground clutter with no role in the simulation (flowers, ferns, stones, logs, reeds). Keep it smaller than the creatures and leave the top of the box empty when the object is short. `lily-pad` lies flat on water and has no ground shadow.
- **Landmarks** (`landmarks/`): large one-off set pieces. The ground shadow is about 200 wide and 70 tall, outlines are 2 to 2.5px, and a file may run to about 180 lines.
- **Creature poses** (`fauna/<species>-<pose>.svg`): the renderer swaps the base file and its poses in place, so anything that differs between two files appears to move. Start each pose as a copy of the base file and change only what the pose needs. Keep the `viewBox`, ground point, colors, outline weights and markings. In `step` (the second walk frame) the head and torso stay within 1 to 2px of the base; only the limbs and tail change. In the two bird flight frames the body stays where it is in the perched file and only the wings move.

## 3D models

The jungle itself is drawn in 3D (canon section 8, ADR 0006). The drawings in this folder are the reference for each model's shape and colors.

- **Look:** realistic. Animals, landmarks and props are textured models that look like the real thing; the land is photographic ground, moving grass, clear water and leafy crowns. A model must still read from the default camera distance, where an animal is about 60 pixels long, so keep silhouettes clean and markings bold. The palette and the 2D drawings in this folder now govern the interface, not the jungle; the code-built low-poly shapes remain only as the fallback for anything without a file.
- **Leaves:** a tree's or bush's crown is a set of flat cards carrying a picture of leaves, round a dark solid heart. The pictures (a spray of broad leaves, a spray of small ones, a frond) are painted in code in near-white, so the card's own palette color decides the green. A model file may do the same with its own single texture; cut-out edges need an alpha channel.
- **Conventions:** glTF binary (`.glb`); y up; standing on y = 0 at the origin; animals face +X; one unit is one tile. Sizes: capybara about 0.7 long, jaguar 0.9, kapok tree 2.8 tall, landmarks about 2.5 across (Old Kapok about 8 tall).
- **Triangle budgets:** small plants and clutter up to 650, trees up to 600, animals up to 2,500, items up to 400, landmarks up to 16,000 (there are only eight). Everything else is drawn by the hundred or the thousand.
- **One mesh and one material per model**, with a single base-colour picture: 256 px for clutter, 512 px for animals, 1024 px for landmarks, in WebP. No shine or bump maps: the game lights every model the same simple way.
- **Animals:** no skeleton. Supply the legs, head, tail, jaw and wings as separate pieces of the same model, each named for what it is (`leg_fl`, `leg_fr`, `leg_bl`, `leg_br`, `head`, `tail`, `jaw`, `wing_l`, `wing_r`; "Leg Front Left" and "hindLegR" are read the same way) and each with its origin at the joint it turns about. Anything inside a named group moves with it, so ears go in `head`. Pieces without such a name move with the body. A snake has no pieces: list it with `slither: true` and its body bends along its length.
- **Animals that come as one fused piece** (generated models do): list them with `walk: "four"` and the legs, head and tail are found from where they are; `cuts` tunes where (`legTop`, `tail`, `head` as fractions of height and length, `legOut` for a low-slung animal). Generate four-legged animals standing square, side-on, legs straight and apart, tail out behind; a snake stretched straight. A bird needs two files: `<id>` standing with its wings folded, and `<id>-flying` with them spread level, listed with `walk: "wings"`.
- **Placing a file:** `length` or `height` sizes it and stands it on the ground; `turn` (degrees) faces it along +X; `tip` lays down one that came standing on end. Check the result on `models-preview.html`.
- **Adding a file:** put it in `assets/models/` and list it in `assets/models/manifest.js` under its canon id. It replaces the code-built model in `assets/world-demo/models3d.js`.

## Naming

- kebab-case, lower case, `.svg`.
- The file name is the canon id: `assets/fauna/<id>.svg`, `assets/flora/<id>.svg`, `assets/items/<id>.svg`, `assets/tiles/<terrain id>.svg`, `assets/ui/<icon id>.svg`, `assets/decor/<id>.svg`, `assets/landmarks/<id>.svg`. Tile variants add `-2` or `-3`; creature poses add `-<pose>`.
- A new species, item, terrain or icon is added to `documentation/canon.md` first, then drawn.

## SVG hygiene

- Root element: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="...">` with the exact canon `viewBox`, plus `width` and `height` equal to the `viewBox` size.
- A `<title>` with a readable name, as the first child.
- Only palette hex values. No `#000`, no `#fff`, no named colors.
- Self-contained: no `<script>`, no external references (`href`, `url(http…)`), no embedded raster images, no `<foreignObject>`, no CSS `@import`.
- Gradients sparingly and only from palette colors (the glowcap halo is the model case).
- `<text>` only in `brand/logo.svg`.
- Well-formed XML. Do not put `--` inside comments.
- Every `id` is unique in the file and starts with the file name (`glowcap-halo-grad`), so files can be inlined into one page together.
- Hand-built from simple shapes: `path`, `polygon`, `ellipse`, `circle`, `rect`. Roughly 25–90 lines per file (UI icons are shorter). No editor metadata, no exported cruft.
- Short comments that name the parts ("shadow side: lower right") are welcome.

## Checklist for a new asset

1. The id exists in canon. The file name is that id.
2. Copy the nearest existing file of the same kind as a starting point.
3. Set the exact `viewBox`, `width`, `height` and `<title>`.
4. Draw the ground shadow first (not for tiles, UI icons or logos), centred on the ground point.
5. Block in the silhouette with the base tone and a same-hue outline.
6. Add the shadow side (lower right) and the lit side (upper left). Stop at three tones.
7. Add a small number of details that help recognition. Remove any that do not survive at display size.
8. Check: only palette hex values; ids prefixed; nothing clipped; base sits on the ground point.
9. Validate that it parses as XML (command in `documentation/claude/rules/assets.md`).
10. Add it to the list in `preview.html`, then look at it at native size, on the demo scene, and on both the dark and the light swatch.

## Do and don't

Do:

- Aim for a silhouette a stranger would recognise at display size.
- Keep the light on the top-left in every file.
- Reuse the same construction as sibling assets (canopy = base blob + shadow crescent + lit patch + two highlights).
- Use color for meaning: teal glow heals, crimson harms, amber is Seeds.
- Keep tile-top detail away from the diamond's edges.
- Make UI icons bold enough to read at 16px.

Don't:

- Don't use pure black or pure white, or any hex value outside the palette.
- Don't outline in black, or outline the outer edges of a tile.
- Don't use blur filters, drop-shadow filters, textures, or smooth photographic gradients.
- Don't move the ground point or change a `viewBox` to make a drawing fit; redraw to fit.
- Don't draw left-facing creature variants.
- Don't embed fonts, images or scripts, and don't paste editor exports unedited.
- Don't put art straight into the web app's public folder; it is copied from `assets/`.
