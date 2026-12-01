import { z } from "zod";
import { DIRECTOR_EVENT_IDS, ITEM_IDS } from "./catalog";

// The only way anything outside the simulation changes the jungle (documentation/architecture/simulation.md, section 8).
// The game server validates and charges for a command before queueing it; the engine applies it at the start of `applyAtTick`.

const stamp = { seq: z.number().int().nonnegative(), applyAtTick: z.number().int().nonnegative() };
const point = { x: z.number().int().nonnegative(), y: z.number().int().nonnegative() };

export const commandSchema = z.discriminatedUnion("type", [
  // x and y are fixed-point. A rain totem takes effect on the region that contains the point.
  z.object({ ...stamp, type: z.literal("place-drop"), itemId: z.enum(ITEM_IDS), ...point }),
  z.object({ ...stamp, type: z.literal("director-event"), eventId: z.enum(DIRECTOR_EVENT_IDS) }),
  z.object({ ...stamp, type: z.literal("start-flood") }),
  z.object({
    ...stamp,
    type: z.literal("rename-creature"),
    creatureId: z.number().int(),
    name: z.string().min(1).max(24),
  }),
  z.object({
    ...stamp,
    type: z.literal("set-contender-sponsor-flag"),
    creatureId: z.number().int(),
    sponsored: z.boolean(),
  }),
]);

export type Command = z.infer<typeof commandSchema>;
export type CommandType = Command["type"];
