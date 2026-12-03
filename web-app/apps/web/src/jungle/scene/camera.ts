import { MAX_VIEW_CHUNKS, WORLD } from "@ecofight/shared";
import * as THREE from "three";
import { chunksPerSide } from "../net/ground";
import { DOTS_FROM, MAX_PITCH, MIN_DIST, MIN_PITCH, maxDist, type Stage } from "./stage";

// The camera: a point on the ground, looked at from a distance, a turn and a tilt; and the pointer, touch and keyboard
// input that moves it. Ported from assets/world-demo/view3d.js. The camera is local: nothing the server does depends on it.

export interface Rig {
  /** Puts the camera where the view state says. `still` leaves the height of its subject alone (for a second view of the scene). */
  place(still?: boolean): void;
  /** A point in the jungle (x, y on the map, h up) as screen pixels; the third number is below 1 when it is in front of the camera. The array is reused. */
  project(x: number, y: number, h: number): readonly [number, number, number];
  onScreen(x: number, y: number): boolean;
  /** Where a ray through this pixel meets the ground, allowing for raised ground. */
  screenToWorld(sx: number, sy: number): [number, number];
  pan(dx: number, dy: number): void;
  turn(dx: number, dy: number): void;
  zoomBy(factor: number, sx: number, sy: number): void;
  /** The chunks on screen with a one-chunk margin, or the far view when that is more than one browser may watch. */
  visibleChunks(): { chunks: number[]; overview: boolean };
}

export function buildRig(stage: Stage): Rig {
  const { camera, view, heights, u } = stage;
  const N = heights.n;
  const far = maxDist(N);
  const pv = new THREE.Vector3();
  const out: [number, number, number] = [0, 0, 0];
  const frustum = new THREE.Frustum();
  const pm = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  const per = chunksPerSide(N);
  const CH = WORLD.chunkSize;

  function place(still = false): void {
    const cp = Math.cos(view.pitch);
    const sp = Math.sin(view.pitch);
    if (!still) view.tgtY += (heights.groundY(view.tgtX, view.tgtZ) - view.tgtY) * 0.2;
    // camera shake is decoration, and is left out for anyone who asked for less motion
    const sx = view.shake > 0.3 && !view.calm ? (Math.random() - 0.5) * view.shake * view.dist * 0.0015 : 0;
    const cx = view.tgtX + Math.sin(view.yaw) * cp * view.dist + sx;
    const cz = view.tgtZ + Math.cos(view.yaw) * cp * view.dist + sx;
    // a low camera rides over hills rather than through them
    camera.position.set(cx, Math.max(view.tgtY + sp * view.dist, heights.groundY(cx, cz) + 1.2, 0.6), cz);
    camera.lookAt(view.tgtX, view.tgtY, view.tgtZ);
    u.cam.value.copy(camera.position);
    u.tgt.value.set(view.tgtX, view.tgtY, view.tgtZ);
    u.center.value.set(view.tgtX, view.tgtZ);
    u.cut.value = Math.max(0, Math.min(1, (95 - view.dist) / 30));
    camera.near = Math.max(0.3, view.dist * 0.03);
    camera.far = view.dist * 6 + 900;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  function project(x: number, y: number, h: number): readonly [number, number, number] {
    pv.set(x, h, y).project(camera);
    out[0] = (pv.x * 0.5 + 0.5) * view.width;
    out[1] = (-pv.y * 0.5 + 0.5) * view.height;
    out[2] = pv.z;
    return out;
  }

  function screenToWorld(sx: number, sy: number): [number, number] {
    const nx = (sx / view.width) * 2 - 1;
    const ny = -((sy / view.height) * 2 - 1);
    const a = new THREE.Vector3(nx, ny, -1).unproject(camera);
    const b = new THREE.Vector3(nx, ny, 1).unproject(camera).sub(a);
    let h = view.tgtY;
    let x = view.tgtX;
    let z = view.tgtZ;
    for (let k = 0; k < 3; k++) {
      if (Math.abs(b.y) < 1e-6) break;
      const t = (h - a.y) / b.y;
      if (t <= 0) break; // the ray points at the sky
      x = a.x + b.x * t;
      z = a.z + b.z * t;
      h = heights.groundY(x, z);
    }
    return [x, z];
  }

  return {
    place,
    project,
    screenToWorld,
    onScreen(x, y) {
      const p = project(x, y, heights.groundY(x, y));
      return p[2] < 1 && p[0] > -150 && p[1] > -150 && p[0] < view.width + 150 && p[1] < view.height + 150;
    },
    pan(dx, dy) {
      const k = (view.dist * 2 * Math.tan((camera.fov * 0.5 * Math.PI) / 180)) / view.height;
      const f = (dy * k) / Math.max(0.3, Math.sin(view.pitch));
      const s = dx * k;
      view.tgtX -= Math.cos(view.yaw) * s + Math.sin(view.yaw) * f;
      view.tgtZ -= -Math.sin(view.yaw) * s + Math.cos(view.yaw) * f;
    },
    turn(dx, dy) {
      view.yaw -= dx * 0.006;
      view.pitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, view.pitch + dy * 0.005));
    },
    zoomBy(factor, sx, sy) {
      const before = screenToWorld(sx, sy);
      const d = Math.max(MIN_DIST, Math.min(far, view.dist * factor));
      const k = 1 - d / view.dist;
      view.dist = d;
      view.tgtX += (before[0] - view.tgtX) * k;
      view.tgtZ += (before[1] - view.tgtZ) * k;
    },
    visibleChunks() {
      if (view.dist > DOTS_FROM) return { chunks: [], overview: true };
      pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(pm);
      // nothing further than this is drawn as itself, however far the frustum reaches toward the horizon
      const reach = Math.max(90, view.dist * 3);
      const found: { chunk: number; d: number }[] = [];
      for (let cy = 0; cy < per; cy++) {
        for (let cx = 0; cx < per; cx++) {
          const x = (cx + 0.5) * CH;
          const z = (cy + 0.5) * CH;
          const d = Math.hypot(x - view.tgtX, z - view.tgtZ);
          if (d > reach + CH) continue;
          // the chunk's own half-diagonal, plus one chunk of margin all round
          sphere.center.set(x, view.tgtY, z);
          sphere.radius = CH * 0.71 + CH;
          if (frustum.intersectsSphere(sphere)) found.push({ chunk: cy * per + cx, d });
        }
      }
      const overview = found.length > MAX_VIEW_CHUNKS;
      if (overview) {
        // too much to watch in full: the nearest chunks as themselves, the rest as dots
        found.sort((a, b) => a.d - b.d);
        found.length = MAX_VIEW_CHUNKS;
      }
      return { chunks: found.map((f) => f.chunk).sort((a, b) => a - b), overview };
    },
  };
}

export interface InputHandlers {
  /** The spectator took the camera: the Director cam and following stop. */
  manual(): void;
  /** A click or tap that was not a drag. */
  tap(sx: number, sy: number): void;
  /** Space, or a number key: go to the action. -1 is "the best one; again for the next". */
  goToAction(index: number): void;
  togglePanels(): void;
}

/** Drag to pan, right-drag (or Shift-drag, or two fingers) to turn and tilt, wheel or pinch to zoom, keys to move. Returns the function that removes it all. */
export function attachInput(
  stage: Stage,
  rig: Rig,
  canvas: HTMLCanvasElement,
  handlers: InputHandlers,
): { keys: Set<string>; detach(): void } {
  const { view } = stage;
  const far = maxDist(stage.heights.n);
  const pointers = new Map<number, { x: number; y: number; turning: boolean }>();
  const keys = new Set<string>();
  let dragMoved = 0;
  let pinchDist = 0;
  let pinchAngle = 0;
  const local = (e: PointerEvent | WheelEvent): [number, number] => {
    const box = canvas.getBoundingClientRect();
    return [e.clientX - box.left, e.clientY - box.top];
  };
  const pair = () => {
    const [a, b] = [...pointers.values()];
    return a && b ? { d: Math.hypot(a.x - b.x, a.y - b.y), angle: Math.atan2(b.y - a.y, b.x - a.x), a, b } : null;
  };

  const down = (e: PointerEvent) => {
    canvas.setPointerCapture(e.pointerId);
    const [x, y] = local(e);
    pointers.set(e.pointerId, { x, y, turning: e.button === 2 || e.shiftKey || e.ctrlKey });
    dragMoved = 0;
    const two = pointers.size === 2 ? pair() : null;
    if (two) {
      pinchDist = two.d;
      pinchAngle = two.angle;
    }
  };
  const move = (e: PointerEvent) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const [x, y] = local(e);
    const dx = x - prev.x;
    const dy = y - prev.y;
    prev.x = x;
    prev.y = y;
    if (pointers.size === 1) {
      dragMoved += Math.abs(dx) + Math.abs(dy);
      if (prev.turning) rig.turn(dx, dy);
      else if (dragMoved > 4) {
        handlers.manual();
        rig.pan(dx, dy);
      }
    } else if (pointers.size === 2) {
      const two = pair();
      if (!two) return;
      if (pinchDist > 0 && two.d > 0) {
        rig.zoomBy(pinchDist / two.d, (two.a.x + two.b.x) / 2, (two.a.y + two.b.y) / 2);
        let da = two.angle - pinchAngle;
        da -= Math.round(da / 6.2832) * 6.2832;
        view.yaw -= da;
      }
      pinchDist = two.d;
      pinchAngle = two.angle;
      dragMoved = 99;
    }
  };
  const up = (e: PointerEvent) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    pointers.delete(e.pointerId);
    if (pointers.size === 0 && dragMoved <= 4 && !p.turning && e.type === "pointerup") handlers.tap(p.x, p.y);
  };
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    const [x, y] = local(e);
    rig.zoomBy(Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), x, y);
  };
  const menu = (e: Event) => e.preventDefault();
  /** Keys belong to the jungle unless something that takes typing, or a control that Space would press, has the focus. */
  const typing = (e: KeyboardEvent) =>
    e.target instanceof HTMLElement &&
    e.target.closest("input, textarea, select, button, a, [contenteditable]") !== null;
  const keyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (typing(e)) {
      // a focused button keeps Space and Enter for itself; the camera keys still work from anywhere but a text box
      if (!(e.target instanceof HTMLButtonElement) || e.code === "Space" || e.key === "Enter") return;
    }
    keys.add(k);
    if (e.key === "+" || e.key === "=") view.dist = Math.max(MIN_DIST, view.dist * 0.8);
    else if (e.key === "-") view.dist = Math.min(far, view.dist * 1.25);
    else if (k === "h") handlers.togglePanels();
    else if (e.code === "Space") {
      e.preventDefault();
      handlers.goToAction(-1);
    } else if (e.key >= "1" && e.key <= "3") handlers.goToAction(Number(e.key) - 1);
  };
  const keyUp = (e: KeyboardEvent) => keys.delete(e.key.toLowerCase());
  const blur = () => keys.clear();

  canvas.addEventListener("contextmenu", menu);
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("wheel", wheel, { passive: false });
  window.addEventListener("keydown", keyDown);
  window.addEventListener("keyup", keyUp);
  window.addEventListener("blur", blur);
  return {
    keys,
    detach() {
      canvas.removeEventListener("contextmenu", menu);
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("wheel", wheel);
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", blur);
    },
  };
}
