# ADR 0005: a 500 × 500 world, sent to spectators by the chunk

- **Date:** 2026-12-02
- **Status:** Accepted

## Context

The first plan assumed a 64 × 64 map with about 1,000 things on it, small enough to send every spectator the whole world five times a second. The look-and-feel prototype (`assets/world-demo.html`) showed that a much larger jungle is what makes the show: herds, distances, places to explore. The owner chose **500 × 500 tiles**: 250,000 tiles, about 3,300 animals, 350 colonies and 48,000 plants and fungi.

At that size three earlier assumptions stop holding:

- Sending everyone everything is about 3,700 moving things five times a second, tens of kilobytes a second per spectator.
- Plants as individual objects would be 48,000 objects to step and snapshot.
- The ground itself is a megabyte, too much to repeat in socket messages.

## Decision

1. **The map is cut into 25 × 25-tile chunks** (400 of them). A browser tells the server which chunks its screen covers (`world:view`, at most 64) and is sent only those.
2. **A chunk update is the chunk's complete state** (`world:chunk`): every creature, colony, item and hazard in it, five times a second. The server builds each watched chunk once and sends the same bytes to every spectator watching it, through one Socket.IO room per chunk. There is no chain of differences to keep in step: a lost or late update is simply replaced by the next one.
3. **Zoomed out past 64 chunks**, the browser asks for the overview instead (`world:overview`): every animal as a tile position and a species, once a second, which is what a far view can show anyway.
4. **Everyone also gets a small `world:delta`** five times a second with the hour, the weather, the flood and where the 12 Contenders are, so the show's main characters can always be found.
5. **The ground is fetched once over HTTP** (`/world/grid/<seasonId>`, compressed, cacheable for the whole season): terrain, elevation, region and plant type per tile. Where a plant stands inside its tile is computed from the seed on both sides and never sent.
6. **Plants live in the tile arrays** in the simulation, at most one per tile, instead of as objects.

## Consequences

- A spectator at a normal zoom receives a handful of chunks: a few kilobytes a second, however big the world is.
- Every spectator watching the same chunk is sent exactly the same message, which is what keeps the show identical for everyone. A test in the game server holds two connections to this.
- Sending whole chunks costs more bytes than sending only what changed. It is the simple, self-healing choice for the first version; switching a chunk to differences later does not change who is sent what.
- A creature that walks out of every chunk a browser is watching just stops being listed; the browser lets it go.
- Slow-changing details (needs, traits, history) are not in the stream. The browser asks for them when someone opens a creature's panel (`creature:inspect`).
- Area-of-interest streaming moves from Phase 5 to Phase 2, because the map is too big to launch without it. Fanning out across several server processes stays in Phase 5.
- The starting counts in canon were scaled to the new size and will be tuned with the harness.
