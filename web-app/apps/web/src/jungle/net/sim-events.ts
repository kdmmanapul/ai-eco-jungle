import {
  DEATH_CAUSES,
  DIRECTOR_EVENT_IDS,
  ITEM_IDS,
  REGION_IDS,
  type SimEventType,
  SPECIES_IDS,
  WEATHER_IDS,
} from "@ecofight/shared";
import { z } from "zod";

// Simulation events as they arrive in `world:chunk` and `feed:event`. `@ecofight/shared` types them (events.ts) but has
// no schema for them yet, and they cross a trust boundary here, so this one mirrors that file. The check at the bottom
// fails the build when shared gains an event this schema does not know.

const at = { tick: z.number().int(), x: z.number().int(), y: z.number().int() };
const id = z.number().int();
const hunt = { ...at, hunterId: id, preyId: id };
const drop = { ...at, itemEntityId: id, itemId: z.enum(ITEM_IDS) };
const species = z.enum(SPECIES_IDS);

export const wireEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("birth"), ...at, creatureId: id, parentId: id, speciesId: species }),
  z.object({
    type: z.literal("creature-died"),
    ...at,
    creatureId: id,
    speciesId: species,
    cause: z.enum(DEATH_CAUSES),
    killerId: id.nullable(),
  }),
  z.object({ type: z.literal("hunt-started"), ...hunt }),
  z.object({ type: z.literal("hunt-success"), ...hunt }),
  z.object({ type: z.literal("hunt-wounded"), ...hunt }),
  z.object({ type: z.literal("hunt-missed"), ...hunt }),
  z.object({ type: z.literal("hunt-repelled"), ...hunt }),
  z.object({ type: z.literal("fight-started"), ...at, aId: id, bId: id }),
  z.object({ type: z.literal("fight-ended"), ...at, winnerId: id, loserId: id }),
  z.object({ type: z.literal("creature-poisoned"), ...at, creatureId: id }),
  z.object({ type: z.literal("creature-healed"), ...at, creatureId: id }),
  z.object({ type: z.literal("drop-incoming"), ...drop, landsAtTick: z.number().int() }),
  z.object({ type: z.literal("drop-landed"), ...drop }),
  z.object({ type: z.literal("drop-claimed"), ...drop, creatureId: id }),
  z.object({ type: z.literal("drop-expired"), ...drop }),
  z.object({
    type: z.literal("contender-fell"),
    ...at,
    contenderIndex: z.number().int(),
    creatureId: id,
    cause: z.enum(DEATH_CAUSES),
    killerId: id.nullable(),
    legacyPoints: z.number().int(),
  }),
  z.object({ type: z.literal("came-of-age"), ...at, creatureId: id, speciesId: species, parentId: id.nullable() }),
  z.object({ type: z.literal("colony-collapsed"), ...at, colonyId: id, speciesId: species }),
  z.object({ type: z.literal("colony-founded"), ...at, colonyId: id, speciesId: species }),
  z.object({ type: z.literal("newcomers-arrived"), ...at, speciesId: species, count: z.number().int() }),
  z.object({ type: z.literal("lightning"), ...at }),
  z.object({ type: z.literal("migration"), ...at, speciesId: species, count: z.number().int() }),
  z.object({
    type: z.literal("weather-changed"),
    tick: z.number().int(),
    regionId: z.enum(REGION_IDS),
    weather: z.enum(WEATHER_IDS),
  }),
  z.object({
    type: z.literal("director-event"),
    tick: z.number().int(),
    eventId: z.enum(DIRECTOR_EVENT_IDS),
    regionId: z.enum(REGION_IDS).nullable(),
  }),
  z.object({ type: z.literal("species-extinct"), tick: z.number().int(), speciesId: species }),
  z.object({ type: z.literal("flood-started"), tick: z.number().int(), finale: z.boolean() }),
  z.object({ type: z.literal("flood-level"), tick: z.number().int(), level: z.number().int() }),
  z.object({ type: z.literal("flood-ended"), tick: z.number().int() }),
  z.object({
    type: z.literal("season-ended"),
    tick: z.number().int(),
    winnerContenderIndex: z.number().int().nullable(),
  }),
  z.object({ type: z.literal("command-rejected"), tick: z.number().int(), seq: z.number().int(), reason: z.string() }),
]);
export type WireEvent = z.infer<typeof wireEvent>;

type Unknown = Exclude<SimEventType, WireEvent["type"]>;
// fails to compile when `SimEvent` in @ecofight/shared has a type this schema lacks
const everyEventIsKnown: Unknown extends never ? true : never = true;
void everyEventIsKnown;

/** An event from the wire, or null when it is of a kind this build does not know (a newer server). */
export function parseEvent(raw: unknown): WireEvent | null {
  const parsed = wireEvent.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
