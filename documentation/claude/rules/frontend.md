# Frontend rules (`apps/web`)

The web app shows the jungle and collects requests. It never decides an outcome. Design: `documentation/architecture/overview.md` and `realtime-protocol.md`.

## Next.js

- App Router. Components are server components unless they need state, effects or browser APIs; add `"use client"` only to those.
- Public pages (season, creature profile, leaderboard) read the database on the server through `packages/db`, read-only.
- Anything that changes game state (a drop, a stake, a vote) goes to the game server over the socket. Do not add Next.js API routes that write game data; auth routes are the exception.
- Only `NEXT_PUBLIC_*` variables may be read in client code.

## The jungle view

- The jungle is drawn in 3D with Three.js in a client-only component, loaded with `next/dynamic` and `ssr: false` (ADR 0006).
- World state lives outside React, in a plain store that the scene reads each frame. React renders the interface around the canvas (wallet, feed, panels) and subscribes to small slices of that store. Do not put the creature list in React state: it changes five times a second.
- The client interpolates between server updates. It does not run simulation rules or predict outcomes.
- Every spectator sees the same jungle. Anything that reads as fact (where a creature is, what it is doing, the weather, a lightning strike, a drop) comes from server state. Only decoration may be invented in the browser (particles, cloud shadows, which step of a walk shows). The list is in `realtime-protocol.md`, section 4.
- No pause, rewind or speed control. The jungle has one clock for everyone. Slow motion on a big moment is local and is made up straight afterwards.

## Drawing in 3D

- World units: one tile is 1 across; the jungle's x and y are the scene's x and z; up is y. One elevation level is 0.9 high.
- The ground is one height per tile corner, worked out from the tiles' levels and the season seed, never from the browser's clock or random numbers: every spectator must get the same hills. Everything that stands or walks on the ground asks the same function for its height.
- Water is a sheet over the wet tiles and one tile beyond; the shoreline is wherever the ground rises through it. Do not draw water tile by tile.
- Grass, particles and anything else counted in the tens of thousands live in one patch that follows the camera and are placed in the shader. They are decoration: drop them first when frames run slow.
- Decoration that drifts (clouds and their shadows, gusts in the grass) follows the jungle's clock, not the browser's, so it matches between spectators; nothing may depend on it.
- Every model is looked up by canon id. It is either loaded from a `.glb` or, failing that, built in code; drawing code must not care which.
- Pictures (ground, bark, leaves) and models are optional at run time: if a file fails to load, draw the fallback and carry on. Never block the jungle on an asset.
- Draw many of the same thing with one instanced mesh. Never create one mesh object per creature or per plant.
- Animals move through the part labels on their model (legs, head, tail, jaw, wings) and a few numbers per animal, in the shader. Do not add per-animal skeletons. A model file gets its labels from the names of its pieces.
- Adding lines to one of Three.js's standard materials goes through one helper that also gives the material its own program key; two materials with different added lines must never share a compiled shader.
- Keep distance rules in one place: simpler trees far away, small plants only near the camera, animals as dots from far out, and a lower detail level when frames run slow.
- Names, markers and bubbles are drawn on a 2D layer over the scene, placed by projecting the world position.
- A tree between the camera and its subject turns see-through. Nothing may hide a Contender.

## Art

Art comes from `assets/` at the repo root and is copied into the app by the sync script. Do not edit the copies and do not add art directly under `apps/web/public`.

## Interface

- Design for a phone first: 16px side gutters, no sideways page scroll, touch pan and pinch zoom on the canvas.
- Everything the canvas shows that matters (deaths, births, drops, results) also appears in the text event feed, which is the accessible version of the show. Controls are reachable by keyboard and labelled.
- Respect `prefers-reduced-motion`: no camera shake or flashing.
- A spend shows as pending until the server acknowledges it, then updates from `wallet:update`. On an error code, show the reason and restore the previous state.

## Wording

Use **predict**, **stake**, **pool**, **share** and **Seeds**. Do not use "bet", "wager", "odds", "cash" or "payout" anywhere a spectator can read.
