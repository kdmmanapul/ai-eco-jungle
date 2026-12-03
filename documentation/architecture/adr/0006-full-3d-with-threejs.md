# ADR 0006: the jungle is drawn in full 3D with Three.js

- **Date:** 2026-12-02
- **Status:** Accepted. Replaces [ADR 0004](0004-isometric-2d-with-pixijs.md).

## Context

ADR 0004 chose a fixed-angle 2.5D isometric picture drawn with PixiJS. Two prototypes of the same jungle were then built side by side in `assets/world-demo.html`: the 2D isometric view, and a 3D view (`?view=3d`). In 2D the camera cannot turn, tall trees hide the action, and light, shadow and depth have to be faked. The owner compared the two and chose 3D.

## Decision

Draw the world in **full 3D with Three.js** (WebGL), with real models rather than flat cut-outs.

- **Models.** Every animal, plant, landmark and item has a 3D model, looked up by its canon id. A model is either built in code from simple shapes (the starting set, low-poly and toy-like) or loaded from a `.glb` file that replaces it. Nothing else in the client knows which.
- **Many of the same thing are drawn in one call** (instancing): one mesh per species and one per kind of plant per region of the map.
- **Animals move by code, not by a skeleton.** Each animal model labels the parts that move (legs, head, tail, jaw, wings); a small shader swings them from a few numbers per animal. This is what lets thousands of animals move at once. A model file is labelled from the names of its pieces (`leg_fl`, `head`, `tail` and so on); one without such names moves as one piece.
- **Distance.** Far trees use a simpler shape, small plants are drawn only near the camera, and from far enough away animals are drawn as dots.
- **Camera.** Spectators pan, zoom, turn and tilt. A tree standing between the camera and what it looks at turns see-through.
- **Elevation is real height**: hills and ridges shaped from the tiles' levels, rivers in gorges below their banks, and The Flood as water rising over the low ground.
- **The look is realistic** (the owner's choice on 2026-12-02, after the first flat-shaded prototype). Textured model files for animals, landmarks and props; photographic pictures for the ground, bark and leaves; grass that moves in the wind, clear water that mirrors the sky, clouds that shade the ground, and a camera-like exposure. The model and picture files are generated assets kept in `assets/models/` and `assets/textures/`; without them the client falls back to code-built shapes and patterns made from noise.
- **A model in one fused piece still moves.** Generated models have no separate limbs, so the client finds legs, head, tail or wings from their position on the body and bends the skin at the joints with a weight per point. This keeps animation in the shader, with no skeletons.
- **The 2D art stays** for the interface (panels, icons, the minimap picture) and as the reference for how each thing should look.

## Consequences

- The camera becomes part of the show: the Director cam can circle a hunt, and nothing stays hidden behind a tree.
- The look depends on the models. The code-built set is deliberately simple; better files can replace them one at a time through `assets/models/manifest.js`.
- Animal models from files move either through named pieces with their origins at the joints, or, for a fused mesh, through parts found by position (good enough for a walk; a pounce or a bite will not look hand-animated). A file animated only by a skeleton is not supported.
- About 5 MB of models and 4 MB of pictures are downloaded on first visit, and a close view of a crowded meadow draws several million triangles at high detail. The detail levels and distance rules matter more than before; simpler far-away versions of the animal models are the next saving if frames run slow.
- WebGL 2 is required. Phones and laptops without a graphics card need the lower detail levels, which the client switches to by itself when frames run slow: medium draws under half the grass and no cast shadows or finishing passes; low draws no grass at all.
- The grass and the particles are placed in the vertex shader from a texture of ground heights, which needs half-float textures (standard in WebGL 2).
- The server and the protocol do not change: they send positions and actions, not pictures.
- PixiJS and pixi-viewport leave the stack; Three.js joins it.
