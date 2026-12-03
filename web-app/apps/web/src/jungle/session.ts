import { connectJungle, type JungleConnection, type TokenProvider } from "./net/connection";
import { Spender } from "./net/spend";
import { WorldStore } from "./net/world-store";
import type { Sound } from "./scene/sound";

// One spectator's link to the jungle: the store, the socket, the spender and the sound. It outlives the 3D scene, which
// is rebuilt for each season; it ends when the page does.

/** The watched creature's panel asks the server about it this often (realtime-protocol.md, `creature:inspect`). */
const INSPECT_EVERY_MS = 500;

export interface JungleSession {
  readonly store: WorldStore;
  readonly connection: JungleConnection;
  readonly spender: Spender;
  /** Sound starts off; nothing is downloaded until it is turned on. */
  setSound(on: boolean): void;
  /** The sound system, once the asset list has been read. */
  attachSound(sound: Sound): void;
  readonly sound: Sound | null;
  dispose(): void;
}

export function startSession(options: { url: string; token: TokenProvider }): JungleSession {
  const store = new WorldStore();
  const connection = connectJungle(store, options);
  const spender = new Spender(store, connection);
  let sound: Sound | null = null;
  let wantSound = false;

  let asking = false;
  const inspectTimer = setInterval(() => {
    const watched = store.ui.get("watched");
    if (!watched || asking) return;
    asking = true;
    const id = watched.id;
    connection
      .inspect(id)
      .then((result) => {
        if (result.kind === "found") store.setWatchedDetail(id, result.creature);
        else if (result.kind === "gone") store.setWatchedDetail(id, null);
      })
      .finally(() => {
        asking = false;
      });
  }, INSPECT_EVERY_MS);

  const applySound = () => {
    if (!sound) {
      store.ui.set("sound", wantSound ? "on" : "off");
      return;
    }
    const ok = sound.setOn(wantSound);
    store.ui.set("sound", ok ? (wantSound ? "on" : "off") : "unavailable");
  };

  return {
    store,
    connection,
    spender,
    get sound() {
      return sound;
    },
    setSound(on) {
      wantSound = on;
      applySound();
    },
    attachSound(next) {
      sound = next;
      if (wantSound) applySound();
    },
    dispose() {
      clearInterval(inspectTimer);
      connection.close();
      sound?.dispose();
      sound = null;
    },
  };
}
