# ADR 0004: 2.5D isometric view rendered with PixiJS

- **Date:** 2026-12-01
- **Status:** Superseded by [ADR 0006](0006-full-3d-with-threejs.md)

## Context

Spectators watch a 64 × 64 tile jungle with about 1,000 visible things (creatures, trees, plants, fungi, items) in a browser, including on phones. The view needs to show depth and elevation (Canopy Ridge is high ground and matters during The Flood), read clearly when zoomed out, and stay smooth while the world updates 5 times per second. Art is produced as flat vector SVG files (`assets/`), a style that a small team and AI tools can produce consistently.

"2.5D isometric" means a 2D picture drawn with a fixed diagonal camera so that it looks three-dimensional: tiles are diamonds, taller things overlap what is behind them, and there is no real 3D geometry.

## Decision

Render the world as a **2.5D isometric scene with PixiJS v8 and pixi-viewport**.

- PixiJS draws sprites with WebGL (or WebGPU where available). pixi-viewport provides pan, pinch-zoom, bounds and follow-a-creature.
- The canvas is a client-only React component loaded with `next/dynamic` and `ssr: false`. It keeps its own mirror of the world, updated from Socket.IO messages, and renders outside React's update cycle. React draws the panels around it.
- Tile and sprite geometry follow canon: 128 × 96 tile art with a 128 × 64 diamond top, each sprite anchored at its ground point.
- Draw order is by depth: sort by `row + column`, then elevation, so nearer things cover farther ones.
- SVG assets are rasterised into texture atlases at build or load time; sprites are mirrored for the opposite facing.
- Only what is inside the viewport (plus a margin) is drawn.

## Consequences

- One set of 2D assets in one facing; no models, rigs, lighting or camera work.
- Good performance on modest phones: a few thousand sprites is well within what PixiJS handles.
- The camera angle is fixed. No rotation, so something can be hidden behind a tall tree; mitigated by fading trees that cover a selected creature.
- Depth sorting and tile picking (which tile did the spectator click, given elevation) are code we own and must get right; they are covered by the frontend rules and tests.
- Elevation is drawn as stacked tile faces, limited to canon's levels 0–3.
- Animation is simple (sprite frames, tweens, particles). Rich skeletal animation is out of scope for the MVP.
- If WebGL is unavailable, the page falls back to a static message and the text feeds; the public pages still work.

## Alternatives considered

- **True 3D with Three.js or Babylon.js.** Rejected: needs 3D assets and lighting for every species and plant, heavier on phones, and a free camera adds little to watching an ecosystem from above.
- **Top-down 2D.** Simplest to build. Rejected: loses elevation and the diorama look that makes the jungle appealing in screenshots and share images.
- **Phaser.** A complete 2D game framework with isometric support. Rejected: its scene, physics and input systems assume the game logic runs in the client, while here the server owns all logic and the client only draws.
- **Plain Canvas 2D or SVG/DOM elements.** Rejected: redrawing or laying out around a thousand moving sprites per frame is too slow on phones without GPU batching.
