import { WORLD } from "@ecofight/shared";
import { feedLine } from "../net/feed-text";
import type { WireEvent } from "../net/sim-events";
import type { WorldStore } from "../net/world-store";
import type { Rig } from "./camera";
import type { Heights } from "./heights";
import type { Overlay } from "./overlay";
import { PUFF, type Sky } from "./sky";
import type { Sound, SoundName } from "./sound";
import type { ViewState } from "./stage";

// How what happened is shown: rings, hearts, bolts, dust, shake, sound, and slow motion for the big moments. Ported from
// `emit` in assets/world-demo/view3d.js. Every event comes from the server; only the way it is shown is made here.

export interface ShowContext {
  readonly store: WorldStore;
  readonly rig: Rig;
  readonly heights: Heights;
  readonly sky: Sky;
  readonly overlay: Overlay;
  readonly sound: Sound;
  readonly view: ViewState;
  /** Plays a big moment in slow motion with a caption (left out for anyone who asked for less motion). */
  moment(text: string): void;
  /** Shows a big moment out of sight in the inset, while the spectator steers the camera themselves. */
  inset(creatureId: number | null, x: number, y: number, text: string): void;
}

const tiles = (v: number) => v / WORLD.unitsPerTile;

export function createShow(ctx: ShowContext): {
  /** Events from the watched chunks, at the moment the picture reaches them. */
  chunkEvents(events: readonly WireEvent[]): void;
  /** Events from `feed:event`: the ones everyone hears, wherever they are looking. */
  feedEvents(events: readonly WireEvent[]): void;
} {
  const { store, rig, heights, sky, overlay, sound, view } = ctx;
  let farThunderAt = 0;

  /** Louder the closer the camera is. */
  const volume = () => Math.max(0.2, Math.min(1, (26 / view.dist) * 1.3));
  /** A sound for something on screen; things out of sight stay silent. */
  const near = (name: SoundName, x: number, y: number) => {
    if (rig.onScreen(x, y)) sound.play(name, volume());
  };
  const shake = (amount: number) => {
    view.shake = Math.max(view.shake, amount);
  };
  /** A Contender, or the creature the camera is following. */
  const star = (id: number) => store.contenderOf(id) !== null || id === view.followId;
  const hunterCry = (hunterId: number): SoundName => {
    const species = store.speciesOf(hunterId);
    return species === "jaguar" ? "roar" : species === "harpy-eagle" ? "screech" : "squeak";
  };
  const caption = (e: WireEvent) => feedLine(0, e, store)?.text ?? "";
  /** Something big out of sight: the inset shows it, unless Director cam is choosing what to show. */
  const elsewhere = (creatureId: number | null, x: number, y: number, e: WireEvent) => {
    if (!store.ui.get("directorCam") && !rig.onScreen(x, y)) ctx.inset(creatureId, x, y, caption(e));
  };

  function chunkEvents(events: readonly WireEvent[]): void {
    for (const e of events) {
      switch (e.type) {
        case "hunt-success":
        case "hunt-wounded":
        case "hunt-missed":
        case "hunt-repelled": {
          const x = tiles(e.x);
          const y = tiles(e.y);
          const seen = rig.onScreen(x, y);
          const landed = e.type !== "hunt-missed";
          if (seen && landed) {
            shake(e.type === "hunt-success" ? 8 : 5);
            sky.burst(
              x,
              y,
              heights.wetTop(x, y) > heights.groundY(x, y) ? PUFF.water : PUFF.dust,
              e.type === "hunt-success" ? 14 : 8,
              1.2,
            );
          }
          near(landed ? "hit" : "whiff", x, y);
          if (e.type === "hunt-success") near(hunterCry(e.hunterId), x, y);
          if (star(e.hunterId) || star(e.preyId)) {
            if (seen) ctx.moment(caption(e));
            else elsewhere(e.type === "hunt-success" ? e.hunterId : e.preyId, x, y, e);
          }
          break;
        }
        case "hunt-started":
          if (store.speciesOf(e.hunterId) === "jaguar") near("growl", tiles(e.x), tiles(e.y));
          if (store.contenderOf(e.hunterId) || store.contenderOf(e.preyId))
            elsewhere(e.hunterId, tiles(e.x), tiles(e.y), e);
          break;
        case "fight-started":
          near("growl", tiles(e.x), tiles(e.y));
          if (store.contenderOf(e.aId) || store.contenderOf(e.bId)) elsewhere(e.aId, tiles(e.x), tiles(e.y), e);
          break;
        case "creature-died": {
          const x = tiles(e.x);
          const y = tiles(e.y);
          if (e.cause === "drowned") {
            near("splash", x, y);
            if (rig.onScreen(x, y)) sky.burst(x, y, PUFF.water, 10, 1);
          } else near("squeak", x, y);
          break;
        }
        case "birth":
        case "creature-healed":
          overlay.addEffect("heart", tiles(e.x), tiles(e.y), 1.6);
          if (e.type === "birth") near("chime", tiles(e.x), tiles(e.y));
          break;
        case "creature-poisoned":
          overlay.addEffect("puff", tiles(e.x), tiles(e.y), 1.2);
          break;
        case "drop-incoming":
          near("whistle", tiles(e.x), tiles(e.y));
          break;
        case "drop-landed": {
          const x = tiles(e.x);
          const y = tiles(e.y);
          overlay.addEffect("ring", x, y, 1.4);
          if (rig.onScreen(x, y)) {
            shake(4);
            sky.burst(x, y, PUFF.dust, 22, 2);
          }
          near("thud", x, y);
          break;
        }
        case "drop-claimed":
          overlay.addEffect("spark", tiles(e.x), tiles(e.y), 1.2);
          near("chime", tiles(e.x), tiles(e.y));
          break;
        case "lightning": {
          const x = tiles(e.x);
          const y = tiles(e.y);
          if (rig.onScreen(x, y)) {
            sky.flash();
            overlay.addEffect("bolt", x, y, 0.45);
            shake(6);
            sky.burst(x, y, PUFF.spark, 18, 2.4);
            sound.play("thunder");
          } else if (view.now - farThunderAt > 4000) {
            farThunderAt = view.now;
            sound.play("rumble");
          }
          break;
        }
        case "contender-fell":
          if (rig.onScreen(tiles(e.x), tiles(e.y))) ctx.moment(caption(e));
          else elsewhere(null, tiles(e.x), tiles(e.y), e);
          break;
        default:
          break;
      }
    }
  }

  function feedEvents(events: readonly WireEvent[]): void {
    for (const e of events) {
      switch (e.type) {
        case "contender-fell":
          sound.play("sting");
          break;
        case "season-ended":
          sound.play("fanfare");
          break;
        case "flood-started":
          sound.play("thunder");
          break;
        default:
          break;
      }
    }
  }

  return { chunkEvents, feedEvents };
}
