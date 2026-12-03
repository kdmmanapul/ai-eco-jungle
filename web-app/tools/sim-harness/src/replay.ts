import { writeFileSync } from "node:fs";
import { dayAtTick, hourAtTick, SPECIES_IDS } from "@ecofight/shared";
import { createWorld, hashWorld, step, type World } from "@ecofight/sim";
import type { ReplayArgs } from "./args";
import { loadCommands, loadTuning } from "./files";

// The `replay` command: a seed and a tick number are a complete bug report. This runs the seed to that tick and
// shows, or dumps, the state the simulation was in.

/** Runs a seed to a tick and returns the world. */
export function replayTo(args: ReplayArgs): World {
  const commands = args.commandsFile !== null ? loadCommands(args.commandsFile) : [];
  const tuning = args.configFile !== null ? loadTuning(args.configFile) : undefined;
  const world = createWorld({
    seed: args.seed,
    ...(args.size !== null ? { size: args.size } : {}),
    ...(tuning !== undefined ? { tuning } : {}),
  });
  for (let tick = 1; tick <= args.toTick; tick++) step(world, tick === 1 ? commands : []);
  return world;
}

/** The state as JSON, with the tile arrays written out as plain arrays of numbers. */
export function dumpWorld(world: World): string {
  return JSON.stringify(world, (_key, value: unknown) =>
    // safe: every typed array in the world is one of the unsigned integer kinds, which Array.from reads as numbers
    ArrayBuffer.isView(value) ? Array.from(value as Uint8Array) : value,
  );
}

export function replayCommand(args: ReplayArgs): string {
  const world = replayTo(args);
  const tick = world.meta.tick;
  const hour = hourAtTick(tick);
  const out: string[] = [];
  out.push(
    `seed ${args.seed} at tick ${tick}: day ${dayAtTick(tick)}, ${String(Math.floor(hour)).padStart(2, "0")}:00`,
  );
  out.push(`state hash ${hashWorld(world)}`);
  out.push(`weather ${world.env.weather.join(", ")}; flood level ${world.env.floodLevel} (${world.env.floodPhase})`);
  out.push(`animals ${SPECIES_IDS.map((id, sp) => `${id} ${world.census.fauna[sp] ?? 0}`).join(", ")}`);
  out.push(
    `contenders ${world.contenders.map((k) => `${k.name} ${k.alive ? `alive ${k.legacyPoints} pts` : `fell (${k.cause})`}`).join(", ")}`,
  );
  if (args.dumpFile !== null) {
    writeFileSync(args.dumpFile, dumpWorld(world));
    out.push(`state written to ${args.dumpFile}`);
  }
  return out.join("\n");
}
