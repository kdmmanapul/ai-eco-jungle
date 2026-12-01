# apps/game-server (`@ecofight/game-server`)

The authoritative server: runs the simulation tick loop, streams the world over Socket.IO, applies drops, settles predictions, keeps the Seeds ledger, and runs the narrator and director. Exactly one instance.

Design: `documentation/architecture/overview.md`, `realtime-protocol.md`, `data-model.md`, `ai-narrator.md`.

@../../../documentation/claude/rules/game-server.md
@../../../documentation/claude/rules/economy.md
@../../../documentation/claude/rules/ai-narrator.md
