# Frontend rules (`apps/web`)

The web app shows the jungle and collects requests. It never decides an outcome. Design: `documentation/architecture/overview.md` and `realtime-protocol.md`.

## Next.js

- App Router. Components are server components unless they need state, effects or browser APIs; add `"use client"` only to those.
- Public pages (season, creature profile, leaderboard) read the database on the server through `packages/db`, read-only.
- Anything that changes game state (a drop, a stake, a vote) goes to the game server over the socket. Do not add Next.js API routes that write game data; auth routes are the exception.
- Only `NEXT_PUBLIC_*` variables may be read in client code.

## The canvas

- The jungle is drawn with PixiJS in a client-only component, loaded with `next/dynamic` and `ssr: false`.
- World state lives outside React, in a plain store that the Pixi scene reads each frame. React renders the interface around the canvas (wallet, feed, panels) and subscribes to small slices of that store. Do not put the creature list in React state: it changes five times a second.
- The client interpolates between server updates. It does not run simulation rules or predict outcomes.
- Every spectator sees the same jungle. Anything that reads as fact (where a creature is, what it is doing, the weather, a lightning strike, a drop) comes from server state. Only decoration may be invented in the browser (particles, cloud shadows, which walk frame shows). The list is in `realtime-protocol.md`, section 4.

## Isometric drawing

- A tile at column `c`, row `r` is drawn at `x = (c − r) × 64`, `y = (c + r) × 32`, raised by its elevation.
- Creatures, plants and drops are not tied to tiles: they have continuous positions `(x, y)` in tile units, drawn with the same formula (`(x − y) × 64`, `(x + y) × 32`). Interpolate between server updates so movement is smooth.
- Draw back to front: sort by `x + y`, then by elevation, then by entity id.
- Place each sprite by its ground point from canon section 8 (set the sprite anchor from it); do not nudge positions by hand.
- Creatures face south-east in the art; mirror the sprite for the other direction.
- Skip drawing anything outside the viewport.

## Art

Art comes from `assets/` at the repo root and is copied into the app by the sync script. Do not edit the copies and do not add art directly under `apps/web/public`.

## Interface

- Design for a phone first: 16px side gutters, no sideways page scroll, touch pan and pinch zoom on the canvas.
- Everything the canvas shows that matters (deaths, births, drops, results) also appears in the text event feed, which is the accessible version of the show. Controls are reachable by keyboard and labelled.
- Respect `prefers-reduced-motion`: no camera shake or flashing.
- A spend shows as pending until the server acknowledges it, then updates from `wallet:update`. On an error code, show the reason and restore the previous state.

## Wording

Use **predict**, **stake**, **pool**, **share** and **Seeds**. Do not use "bet", "wager", "odds", "cash" or "payout" anywhere a spectator can read.
