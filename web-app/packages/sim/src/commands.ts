import type { Command } from "@ecofight/shared";
import { runDirectorEvent } from "./env";
import { UNIT } from "./fixed";
import { placeDrop } from "./items";
import { creatureById, EDGE, type Runtime } from "./runtime";
import type { World } from "./state";

/**
 * Whether a drop aimed at this point (in fixed-point units) would be taken by the jungle. The game server asks before it
 * charges, so a paid drop is never turned away for where it was aimed.
 */
export function dropPointAccepted(world: World, x: number, y: number): boolean {
  const max = world.meta.size * UNIT - EDGE - 1;
  return x >= UNIT / 2 && y >= UNIT / 2 && x <= max && y <= max;
}

// Stage 0 of the tick: commands, the only way anything outside the simulation changes the jungle (simulation.md section 8).
// The caller has already checked limits and charged for each one; the engine still checks that its target exists.

/**
 * Adds commands to the queue, keeping it sorted by (applyAtTick, seq). A command whose `seq` is already queued is
 * ignored: `seq` is unique within a season, so a second copy can only be a replay of one already in a restored snapshot.
 */
export function queueCommands(world: World, commands: readonly Command[]): void {
  const pending = world.pendingCommands;
  for (const command of commands) {
    if (pending.some((p) => p.seq === command.seq)) continue;
    let at = pending.length;
    while (at > 0) {
      const before = pending[at - 1];
      if (before === undefined) break;
      if (
        before.applyAtTick < command.applyAtTick ||
        (before.applyAtTick === command.applyAtTick && before.seq <= command.seq)
      ) {
        break;
      }
      at--;
    }
    pending.splice(at, 0, command);
  }
}

function reject(world: World, rt: Runtime, command: Command, reason: string): void {
  rt.events.push({ type: "command-rejected", tick: world.meta.tick, seq: command.seq, reason });
}

function apply(world: World, rt: Runtime, command: Command): void {
  switch (command.type) {
    case "place-drop": {
      if (!dropPointAccepted(world, command.x, command.y)) {
        reject(world, rt, command, "out-of-bounds");
        return;
      }
      placeDrop(world, rt, command.itemId, command.x, command.y);
      return;
    }
    case "director-event": {
      const reason = runDirectorEvent(world, rt, command.eventId);
      if (reason !== null) reject(world, rt, command, reason);
      return;
    }
    case "start-flood": {
      const reason = runDirectorEvent(world, rt, "the-flood");
      if (reason !== null) reject(world, rt, command, reason);
      return;
    }
    case "rename-creature": {
      const c = creatureById(world, rt, command.creatureId);
      if (c === null) {
        reject(world, rt, command, "unknown-creature");
        return;
      }
      c.name = command.name;
      const k = c.contender >= 0 ? world.contenders[c.contender] : undefined;
      if (k !== undefined) k.name = command.name;
      return;
    }
    case "set-contender-sponsor-flag": {
      const c = creatureById(world, rt, command.creatureId);
      if (c === null) {
        reject(world, rt, command, "unknown-creature");
        return;
      }
      c.sponsored = command.sponsored;
      return;
    }
    default: {
      // Every command type is handled above; a new one fails the build here until it is.
      const unhandled: never = command;
      throw new Error(`Unhandled command ${JSON.stringify(unhandled)}`);
    }
  }
}

/**
 * Applies every queued command stamped for this tick, in `seq` order. One stamped for a tick that has already
 * passed (the caller was late handing it over) is applied now rather than lost.
 */
export function applyDueCommands(world: World, rt: Runtime): void {
  const pending = world.pendingCommands;
  const tick = world.meta.tick;
  let due = 0;
  while (due < pending.length && (pending[due]?.applyAtTick ?? tick + 1) <= tick) due++;
  if (due === 0) return;
  const now = pending.splice(0, due);
  // Late commands sort ahead of this tick's by their older tick; `seq` is what fixes the order.
  now.sort((a, b) => a.seq - b.seq);
  for (const command of now) apply(world, rt, command);
}
