import { ACTIVITY_IDS, REGION_IDS, REGIONS } from "@ecofight/shared";
import type { Ground } from "../net/ground";
import type { WorldStore } from "../net/world-store";
import { ACTIVITY_TEXT } from "../words";

// Director cam: the camera goes where the show is. Old Kapok's narration can point it at a creature or a region
// (`cameraFocus`); otherwise it follows the liveliest thing in the "go to the action" list, which is built only from what
// every spectator is sent; and when nothing is going on it visits the Contenders in turn. Ported from `pickDrama` in
// assets/world-demo/sim.js. It only moves this spectator's camera.

/** How long the camera stays on one subject before looking for a better one. */
const HOLD_MS = 11_000;
/** A narration cue is held a little longer: Old Kapok is talking about it. */
const CUE_HOLD_MS = 16_000;

export interface DirectorActions {
  /** Follow this creature (without turning Director cam off). */
  follow(creatureId: number): void;
  lookAt(x: number, y: number): void;
}

export interface Director {
  /** Call once a frame while Director cam is on. */
  step(now: number): void;
  /** Choose again at once: Director cam was just turned on. */
  restart(): void;
}

export function createDirector(store: WorldStore, ground: Ground, act: DirectorActions): Director {
  // the middle of each region, for a cue that names a region
  const sums = REGION_IDS.map(() => ({ x: 0, y: 0, n: 0 }));
  for (let i = 0; i < ground.size * ground.size; i++) {
    const s = sums[ground.region[i] ?? 0];
    if (!s) continue;
    s.x += i % ground.size;
    s.y += Math.floor(i / ground.size);
    s.n++;
  }
  const centres = sums.map((s) => (s.n ? { x: s.x / s.n + 0.5, y: s.y / s.n + 0.5 } : null));

  let nextAt = 0;
  let cueSeen = store.cue?.serial ?? 0;
  let subject: number | null = null;
  let turn = 0;

  const say = (text: string) => store.ui.set("directorNote", text);
  const followIt = (creatureId: number, why: string) => {
    subject = creatureId;
    act.follow(creatureId);
    say(why);
  };

  function pick(): void {
    const hot = store.ui.get("hot");
    for (const h of hot) {
      if (h.creatureId !== null && store.locate(h.creatureId)) {
        followIt(h.creatureId, h.text);
        return;
      }
    }
    const top = hot[0];
    if (top) {
      subject = null;
      act.lookAt(top.x, top.y);
      say(top.text);
      return;
    }
    // nothing going on: visit the Contenders in turn
    const alive = store.ui.get("contenders").filter((c) => c.alive && store.locate(c.creatureId));
    const c = alive[turn++ % Math.max(1, alive.length)];
    if (!c) return;
    const at = store.locate(c.creatureId);
    const doing = at ? ACTIVITY_TEXT[ACTIVITY_IDS[at.track.act] ?? "idle"] : "";
    followIt(c.creatureId, doing ? `${c.name}, ${doing}` : c.name);
  }

  return {
    restart() {
      nextAt = 0;
    },
    step(now) {
      const cue = store.cue;
      if (cue && cue.serial !== cueSeen) {
        cueSeen = cue.serial;
        if (cue.kind === "creature" && store.locate(cue.id)) {
          const name = store.contenderName(cue.id);
          followIt(cue.id, `Old Kapok points to ${name ?? "this one"}`);
          nextAt = now + CUE_HOLD_MS;
          return;
        }
        const centre = cue.kind === "region" ? centres[cue.id] : null;
        const region = REGION_IDS[cue.id];
        if (centre && region) {
          subject = null;
          act.lookAt(centre.x, centre.y);
          say(`Old Kapok looks to ${REGIONS[region].name}`);
          nextAt = now + CUE_HOLD_MS;
          return;
        }
      }
      // a subject that has gone (died, or out of reach) is replaced sooner
      const lost = subject !== null && !store.locate(subject);
      if (now < nextAt && !(lost && now > nextAt - 7000)) return;
      nextAt = now + HOLD_MS;
      pick();
    },
  };
}
