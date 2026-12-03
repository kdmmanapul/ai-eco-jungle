import type { WorldStore } from "../net/world-store";
import type { Rig } from "./camera";
import type { Stage } from "./stage";

// The inset: a second, small view of something big happening out of sight (a Contender hunted, struck or fallen) while
// the spectator is steering the camera themselves. It is the same scene drawn again from another camera, into the
// corner of the picture that its frame sits over. Click it to go there. Ported from the inset in assets/world-demo/view3d.js.

/** How long the inset stays up. */
const SHOW_MS = 7500;

export interface Inset {
  /** Shows something at a place (in tiles), following the creature if there is one. */
  show(creatureId: number | null, x: number, y: number, text: string): void;
  /** Draws it, after the main picture. `redraw` brings the scene up to date for the inset's camera. */
  draw(redraw: () => void): void;
  dispose(): void;
}

export function buildInset(
  stage: Stage,
  store: WorldStore,
  rig: Rig,
  host: HTMLElement,
  goThere: (creatureId: number | null, x: number, y: number) => void,
): Inset {
  const { renderer, camera, view } = stage;
  const box = document.createElement("button");
  box.type = "button";
  box.title = "Go there";
  // a phone has it near the top, clear of the action bar; a wider screen over the corner above the map
  box.className =
    "absolute right-4 top-24 hidden aspect-[5/3] w-[46vw] cursor-pointer overflow-hidden rounded-[10px] border-2 border-amber-400 bg-transparent shadow-[0_6px_24px_rgba(0,0,0,.5)] md:top-auto md:right-2.5 md:bottom-[212px] md:w-[300px]";
  const caption = document.createElement("span");
  caption.className =
    "absolute inset-x-0 bottom-0 bg-ink-900/70 px-2 py-0.5 text-left text-[12px] font-semibold text-amber-400";
  box.append(caption);
  host.append(box);

  let until = 0;
  let subject: number | null = null;
  let x = 0;
  let y = 0;
  box.addEventListener("click", () => {
    until = 0;
    box.classList.add("hidden");
    goThere(subject, x, y);
  });

  return {
    show(creatureId, px, py, text) {
      subject = creatureId;
      x = px;
      y = py;
      until = view.now + SHOW_MS;
      caption.textContent = text;
      box.setAttribute("aria-label", `${text}. Go there`);
      box.classList.remove("hidden");
    },
    draw(redraw) {
      if (!until) return;
      if (view.now > until || store.ui.get("panelsHidden")) {
        until = 0;
        box.classList.add("hidden");
        return;
      }
      if (subject !== null) {
        const at = store.locate(subject);
        if (at) {
          x = at.x;
          y = at.y;
        }
      }
      const r = box.getBoundingClientRect();
      const canvas = renderer.domElement.getBoundingClientRect();
      if (r.width < 8) return;
      const keep = [view.tgtX, view.tgtZ, view.tgtY, view.dist, view.pitch, view.shake, view.real] as const;
      view.tgtX = x;
      view.tgtZ = y;
      view.tgtY = stage.heights.groundY(x, y);
      view.dist = 15;
      view.pitch = 0.7;
      view.shake = 0;
      view.real = 0;
      camera.aspect = r.width / r.height;
      rig.place(true);
      redraw();
      const left = r.left - canvas.left;
      const bottom = canvas.bottom - r.bottom;
      renderer.setScissorTest(true);
      renderer.setViewport(left, bottom, r.width, r.height);
      renderer.setScissor(left, bottom, r.width, r.height);
      renderer.render(stage.scene, camera);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, view.width, view.height);
      [view.tgtX, view.tgtZ, view.tgtY, view.dist, view.pitch, view.shake, view.real] = keep;
      // put the main camera back: clicks between frames are worked out from it
      camera.aspect = view.width / view.height;
      rig.place(true);
    },
    dispose() {
      box.remove();
    },
  };
}
