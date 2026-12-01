# packages/shared (`@ecofight/shared`)

Catalogs (species, items, terrain, regions, director events), the Zod schemas for every Socket.IO message, protocol types and constants. Used by every other package, so it imports nothing from the workspace; its only dependency is `zod`.

- The catalogs mirror `documentation/canon.md`. Change both together.
- Id types (`SpeciesId`, `ItemId`, …) are generated from the catalog objects. Do not hand-write the lists.
- A change to a message schema is a protocol change: update `documentation/architecture/realtime-protocol.md` and both the game server and the web app in the same change.
- No Node-only or browser-only APIs here; this code runs in both.
