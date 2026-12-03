import type { DeathCause, DirectorEventId, ItemId, RegionId, SpeciesId, WeatherId } from "./catalog";
import type { CreatureId, EntityId } from "./ids";

// What the simulation reports each tick. It never writes sentences: the narrator and the interface do that.
// Positions are fixed-point (256 units per tile).

interface At {
  readonly tick: number;
  readonly x: number;
  readonly y: number;
}

export type SimEvent =
  | (At & {
      readonly type: "birth";
      readonly creatureId: CreatureId;
      readonly parentId: CreatureId;
      readonly speciesId: SpeciesId;
    })
  | (At & {
      readonly type: "creature-died";
      readonly creatureId: CreatureId;
      readonly speciesId: SpeciesId;
      readonly cause: DeathCause;
      readonly killerId: CreatureId | null;
    })
  | (At & { readonly type: "hunt-started"; readonly hunterId: CreatureId; readonly preyId: CreatureId })
  | (At & { readonly type: "hunt-success"; readonly hunterId: CreatureId; readonly preyId: CreatureId })
  | (At & { readonly type: "hunt-wounded"; readonly hunterId: CreatureId; readonly preyId: CreatureId })
  | (At & { readonly type: "hunt-missed"; readonly hunterId: CreatureId; readonly preyId: CreatureId })
  | (At & { readonly type: "hunt-repelled"; readonly hunterId: CreatureId; readonly preyId: CreatureId })
  | (At & { readonly type: "fight-started"; readonly aId: CreatureId; readonly bId: CreatureId })
  | (At & { readonly type: "fight-ended"; readonly winnerId: CreatureId; readonly loserId: CreatureId })
  | (At & { readonly type: "creature-poisoned"; readonly creatureId: CreatureId })
  | (At & { readonly type: "creature-healed"; readonly creatureId: CreatureId })
  | (At & {
      readonly type: "drop-incoming";
      readonly itemEntityId: EntityId;
      readonly itemId: ItemId;
      readonly landsAtTick: number;
    })
  | (At & { readonly type: "drop-landed"; readonly itemEntityId: EntityId; readonly itemId: ItemId })
  | (At & {
      readonly type: "drop-claimed";
      readonly itemEntityId: EntityId;
      readonly itemId: ItemId;
      readonly creatureId: CreatureId;
    })
  | (At & { readonly type: "drop-expired"; readonly itemEntityId: EntityId; readonly itemId: ItemId })
  | (At & {
      readonly type: "contender-fell";
      readonly contenderIndex: number;
      readonly creatureId: CreatureId;
      readonly cause: DeathCause;
      readonly killerId: CreatureId | null;
      readonly legacyPoints: number;
    })
  | (At & {
      readonly type: "came-of-age";
      readonly creatureId: CreatureId;
      readonly speciesId: SpeciesId;
      /** The mother, or null when she is unknown (the first generation). */
      readonly parentId: CreatureId | null;
    })
  | (At & { readonly type: "colony-collapsed"; readonly colonyId: EntityId; readonly speciesId: SpeciesId })
  | (At & { readonly type: "colony-founded"; readonly colonyId: EntityId; readonly speciesId: SpeciesId })
  /** The safety net: a species close to dying out got a small group of newcomers at the map edge. */
  | (At & { readonly type: "newcomers-arrived"; readonly speciesId: SpeciesId; readonly count: number })
  | (At & { readonly type: "lightning" })
  | (At & { readonly type: "migration"; readonly speciesId: SpeciesId; readonly count: number })
  | {
      readonly type: "weather-changed";
      readonly tick: number;
      readonly regionId: RegionId;
      readonly weather: WeatherId;
    }
  | {
      readonly type: "director-event";
      readonly tick: number;
      readonly eventId: DirectorEventId;
      /** The region it was aimed at, or null when it covers the whole map. */
      readonly regionId: RegionId | null;
    }
  | { readonly type: "species-extinct"; readonly tick: number; readonly speciesId: SpeciesId }
  | { readonly type: "flood-started"; readonly tick: number; readonly finale: boolean }
  | { readonly type: "flood-level"; readonly tick: number; readonly level: number }
  | { readonly type: "flood-ended"; readonly tick: number }
  | { readonly type: "season-ended"; readonly tick: number; readonly winnerContenderIndex: number | null }
  | { readonly type: "command-rejected"; readonly tick: number; readonly seq: number; readonly reason: string };

export type SimEventType = SimEvent["type"];
