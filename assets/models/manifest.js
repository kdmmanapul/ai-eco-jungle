// Model files that replace the code-built shapes in the 3D view. Add one line per file:
//   "skull-rock": { file: "models/skull-rock.glb", scale: 1, turn: 0 },
// The id is the canon id (see world-demo/models3d.js for the full list). Files are glTF binary (.glb): y up, standing on
// y = 0 at the origin, facing +X, one unit per tile. `scale` and `turn` (degrees) correct a file that does not follow that.
// An animal moves through its named pieces (leg_fl, leg_fr, leg_bl, leg_br, head, tail, jaw, wing_l, wing_r), each with its origin
// at its joint; add `slither: true` for a snake. The rules are in assets/STYLE-GUIDE.md, "3D models".
// Model files load only when the page comes from a web server (node assets/serve.mjs), not from a double-clicked file.
// A generated model usually comes centred in a box of its own, as one fused piece. `length` (along the way it faces) or `height`
// sizes it and stands it on the ground; `walk: "four"` finds legs, head and tail by where they are (tune with `cuts`), and
// `walk: "wings"` finds the wings of a bird modelled with them spread.
// The files below were generated with Higgsfield (tripo_3d, text to 3D) on 2026-12-02.
const MODEL_FILES = {
  // animals
  jaguar: { file: "models/jaguar.glb", length: 1.3, walk: "four", cuts: { legTop: 0.5, tail: 0.22, head: 0.82 } },
  capybara: { file: "models/capybara.glb", turn: 90, length: 0.75, walk: "four", cuts: { legTop: 0.38, tail: 0, head: 0.74 } },
  tapir: { file: "models/tapir.glb", turn: -90, length: 1.0, walk: "four", cuts: { legTop: 0.45, tail: 0, head: 0.76 } },
  monkey: { file: "models/monkey.glb", turn: -90, length: 0.8, walk: "four", cuts: { legTop: 0.5, tail: 0.42, head: 0.9 } },
  crocodile: { file: "models/crocodile.glb", length: 1.7, walk: "four", cuts: { legTop: 0.45, legOut: 0.45, tail: 0.4, head: 0.8 } },
  python: { file: "models/python.glb", turn: 90, length: 1.4, slither: true },
  frog: { file: "models/frog.glb", turn: 90, length: 0.3 },
  toucan: { file: "models/toucan.glb", turn: -90, height: 0.42 },
  "harpy-eagle": { file: "models/harpy-eagle.glb", turn: 90, height: 0.62 },
  "bee-swarm": { file: "models/bee-swarm.glb", height: 0.62 },
  "toucan-flying": { file: "models/toucan-flying.glb", turn: -90, length: 0.5, walk: "wings" },
  "harpy-eagle-flying": { file: "models/harpy-eagle-flying.glb", length: 0.7, walk: "wings" },
  // landmarks
  "old-kapok": { file: "models/old-kapok.glb", turn: 24, height: 8 },
  "skull-rock": { file: "models/skull-rock.glb", length: 3.4 },
  "sunken-ruins": { file: "models/sunken-ruins.glb", turn: 90, length: 3.6 },
  "stone-idol": { file: "models/stone-idol.glb", turn: 90, height: 3.2 },
  "hollow-log": { file: "models/hollow-log.glb", turn: 50, length: 3.6 },
  "elder-bones": { file: "models/elder-bones.glb", tip: -90, length: 4.2 },
  "vine-arch": { file: "models/vine-arch.glb", height: 3.2 },
  "glow-pool": { file: "models/glow-pool.glb", length: 3.6 },
  // plants and ground clutter
  glowcap: { file: "models/glowcap.glb", height: 0.42 },
  "crimson-cap": { file: "models/crimson-cap.glb", height: 0.42 },
  "mossy-stone": { file: "models/mossy-stone.glb", length: 0.5 },
  "fallen-log": { file: "models/fallen-log.glb", turn: 90, length: 0.85 },
  driftwood: { file: "models/driftwood.glb", turn: 90, length: 0.75 },
  "termite-mound": { file: "models/termite-mound.glb", height: 0.75 },
};
