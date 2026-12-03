import { z } from "zod";
import { DIRECTOR_EVENT_IDS, DIRECTOR_EVENTS, type DirectorEventId } from "./catalog";
import { TIME } from "./config";

// Old Kapok: the numbers and shapes the narrator and the director work with
// (documentation/architecture/ai-narrator.md). The drama scores and pacing gaps are starting values.

/** How much a kind of event matters to the show. The digest sent to the narrator keeps the highest-scoring ones. */
export const DRAMA = {
  contenderFell: 100,
  contenderAction: 80,
  disaster: 70,
  speciesLow: 50,
  dropClaimed: 40,
  hunt: 30,
  fungus: 20,
  birth: 15,
  minor: 10,
  contenderMultiplier: 2,
  sponsoredMultiplier: 1.5,
  /** At most this many events go into one digest. */
  digestMaxEvents: 12,
  /** A stretch whose best event scores below this gets no commentary. */
  quietBelow: 20,
} as const;

/** Limits on the director, counted in ticks so they hold across a pause (canon section 7; the last two are starting values). */
export const DIRECTOR_RULES = {
  /** At most one disaster per real hour. */
  disasterGapTicks: 60 * 60 * TIME.ticksPerSecond,
  /** At least ten real minutes between any two director events. */
  eventGapTicks: 10 * 60 * TIME.ticksPerSecond,
  /** The same event not again within one in-game day. */
  sameEventGapTicks: TIME.ticksPerDay,
} as const;

/** The events the director and the daily vote may choose: everything but the scheduled finale. */
export type PickableEventId = Exclude<DirectorEventId, "the-flood">;
export const PICKABLE_EVENT_IDS: readonly PickableEventId[] = DIRECTOR_EVENT_IDS.filter(
  (id): id is PickableEventId => DIRECTOR_EVENTS[id].tier !== "scheduled",
);
export const isDisaster = (id: DirectorEventId): boolean => DIRECTOR_EVENTS[id].tier === "disaster";

// ---------- what Claude is asked to return (checked again here: its output is a suggestion, not a fact) ----------
export const narrationOutput = z.object({
  lines: z.array(z.string().min(1).max(220)).min(1).max(4),
  headline: z.string().min(1).max(80),
  /** `id` is a creature handle such as "c12" or a region id, and must be one the digest offered. */
  cameraFocus: z.object({ kind: z.enum(["creature", "region", "none"]), id: z.string().max(40).nullable() }),
});
export type NarrationOutput = z.infer<typeof narrationOutput>;

export const directorOutput = z.object({
  event: z.enum([...PICKABLE_EVENT_IDS, "none"]),
  reason: z.string().max(160),
});
export type DirectorOutput = z.infer<typeof directorOutput>;

export const voteProposalOutput = z.object({
  options: z.array(z.enum(PICKABLE_EVENT_IDS)).length(3),
  reason: z.string().max(160),
});
export type VoteProposalOutput = z.infer<typeof voteProposalOutput>;

// ---------- template commentary, used whenever Claude is switched off, slow, or returns something unusable ----------
// Slots: {name} the main subject ("Kira" or "a capybara"), {other} the second subject, {region} a region's name,
// {item} an item, {cause} how something died, {species} a plural species name, {event} a director event.
export const NARRATION_TEMPLATES: Readonly<Record<string, readonly string[]>> = {
  "contender-fell": [
    "{name} is gone: {cause}. The jungle does not stop to mourn, but I shall, for a leaf's fall or so.",
    "And so {name} leaves the stage, {cause}. I have seen worse exits. Not many.",
    "{name} has fallen in {region}. The canopy is a little quieter for it.",
  ],
  "hunt-success": [
    "{name} takes {other} in {region}. Quick, clean, and very final.",
    "Dinner is served in {region}: {name} has caught {other}.",
    "{other} looked the wrong way. {name} did not.",
  ],
  "hunt-missed": [
    "{name} lunges, and {other} is simply somewhere else. Embarrassing for everyone.",
    "{other} slips away from {name}. Hunger is a patient teacher.",
  ],
  "hunt-wounded": [
    "{other} tears free of {name}, hurt but alive. That will be a long night.",
    "{name} draws blood, but {other} is not finished yet.",
  ],
  "hunt-repelled": ["{other} stands its ground and {name} thinks better of it. Wise."],
  "fight-ended": [
    "{name} wins the argument with {other}. There is rarely a rematch.",
    "{other} backs down. {name} keeps the ground.",
  ],
  birth: [
    "New arrivals in {region}: {name} has young to keep alive now.",
    "The jungle grows by a few small, hungry mouths in {region}.",
  ],
  "drop-landed": [
    "Something falls from the sky into {region}: a {item}. Gifts here are rarely free.",
    "A {item} lands in {region}. Let us see who finds it first.",
  ],
  "drop-claimed": [
    "{name} claims the {item}. Whether it was meant for them is another matter.",
    "The {item} is taken by {name}. Fortune favours the nearest.",
  ],
  "weather-changed": [
    "The weather turns over {region}: {cause}.",
    "{region} gets {cause}. The frogs approve. They always do.",
  ],
  "director-event": [
    "I think the jungle could use a {event}. Let us see what it does with one.",
    "Time for a {event}. Hold on to your branches.",
  ],
  migration: [
    "Newcomers at the edge of the map: a herd of {species} walks in.",
    "Fresh {species} arrive. The predators have noticed, I assure you.",
  ],
  "flood-started": [
    "The water is rising. Everything that walks should start thinking about high ground.",
    "Here it comes: the flood. Canopy Ridge has never looked so attractive.",
  ],
  "flood-ended": ["The water goes back where it came from. Count yourselves, if you can."],
  "season-ended": ["The season is over. One of them is still standing, and that is all the jungle ever asks."],
  "species-low": [
    "The {species} are getting scarce. I would not be one today.",
    "Hard times for the {species}: there are few of them left.",
  ],
  quiet: [
    "A quiet stretch. Enjoy it; the jungle is only catching its breath.",
    "Nothing much stirs. Somewhere, something hungry is making a plan.",
    "The canopy hums. I have been standing here four hundred years and it still gets me.",
  ],
};
