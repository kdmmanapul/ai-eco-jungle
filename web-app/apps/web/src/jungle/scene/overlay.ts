import { CREATURE_BITS } from "@ecofight/shared";
import { ACT, type Track, type WorldStore } from "../net/world-store";
import { assetUrl } from "./assets";
import type { Rig } from "./camera";
import type { Stage } from "./stage";

// The 2D layer over the scene: names, crowns, bubbles, chase lines, arrows to action off screen, the bars of a
// slow-motion moment. Everything is placed by projecting its position in the jungle. Ported from the overlay in
// assets/world-demo/view3d.js and the helpers in show.js.

const BONE = "#F4EFE3";
const AMBER = "#F5B841";
const EMBER = "#E4572E";
const INK = "#12181B";

type BubbleKind = "hunt" | "fear" | "fight" | "poison" | "hurt" | "sleep";
export type EffectKind = "puff" | "ring" | "spark" | "heart" | "bolt";

interface Effect {
  kind: EffectKind;
  x: number;
  y: number;
  /** Seconds on the drawing clock. */
  from: number;
  seconds: number;
  seed: number;
}

export interface Moment {
  text: string;
  /** Milliseconds on the browser's clock. */
  from: number;
  until: number;
}

export interface Overlay {
  resize(): void;
  draw(near: readonly Track[], moment: Moment | null): void;
  /** Something to show for a moment at a place: a ring where a drop lands, a heart at a birth, a bolt of lightning. */
  addEffect(kind: EffectKind, x: number, y: number, seconds: number): void;
  /** The index (into the "go to the action" list) of the edge arrow under this point, or -1. */
  hitArrow(sx: number, sy: number): number;
}

function loadIcon(name: string): HTMLImageElement {
  const img = new Image();
  img.decoding = "async";
  img.src = assetUrl(`ui/${name}.svg`);
  return img;
}

export function buildOverlay(stage: Stage, store: WorldStore, rig: Rig, canvas: HTMLCanvasElement): Overlay {
  const { view, heights } = stage;
  const context = canvas.getContext("2d");
  if (!context) {
    return { resize: () => {}, draw: () => {}, addEffect: () => {}, hitArrow: () => -1 };
  }
  // declared after the check, so the functions below (hoisted or not) all see a context that is there
  const ctx: CanvasRenderingContext2D = context;
  const icons = { crown: loadIcon("crown"), health: loadIcon("health"), pin: loadIcon("map-pin") };
  const effects: Effect[] = [];
  /** Screen positions of the arrows drawn this frame: x, y, index into the hot list. */
  const arrows: number[] = [];

  const icon = (img: HTMLImageElement, x: number, y: number, size: number) => {
    // an icon that failed to load is simply left out
    if (img.complete && img.naturalWidth > 0) ctx.drawImage(img, x, y, size, size);
  };

  const label = (text: string, sx: number, sy: number, color: string, size = 12) => {
    ctx.font = `600 ${size}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(18,24,27,.85)";
    ctx.strokeText(text, sx, sy);
    ctx.fillStyle = color;
    ctx.fillText(text, sx, sy);
  };

  /** A small speech bubble with its tail on the animal. */
  const bubble = (x: number, y: number, kind: BubbleKind) => {
    const w = 22;
    const hh = 18;
    const bx = x - w / 2;
    const by = y - hh - 7;
    const hot = kind === "hunt" || kind === "fight";
    ctx.fillStyle = hot ? EMBER : BONE;
    ctx.strokeStyle = "rgba(18,24,27,.6)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(bx, by, w, hh, 6);
    ctx.moveTo(x - 4, by + hh - 0.5);
    ctx.lineTo(x, by + hh + 6);
    ctx.lineTo(x + 4, by + hh - 0.5);
    ctx.fill();
    ctx.stroke();
    if (kind === "fear" || kind === "hunt" || kind === "fight") {
      ctx.font = "800 13px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = hot ? BONE : EMBER;
      ctx.fillText(kind === "fight" ? "#!" : kind === "hunt" ? "!" : "!!", x, by + 13.5);
    } else if (kind === "poison") {
      ctx.fillStyle = "#C8324B";
      ctx.beginPath();
      ctx.arc(x, by + 9, 5, 0, 6.283);
      ctx.fill();
      ctx.strokeStyle = BONE;
      ctx.beginPath();
      ctx.moveTo(x - 2.5, by + 6.5);
      ctx.lineTo(x + 2.5, by + 11.5);
      ctx.moveTo(x + 2.5, by + 6.5);
      ctx.lineTo(x - 2.5, by + 11.5);
      ctx.stroke();
    } else icon(icons.health, x - 7, by + 2, 14);
  };

  const dashedEllipse = (x: number, y: number, rx: number, color: string, dash: [number, number], speed: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.setLineDash(dash);
    ctx.lineDashOffset = -view.vt * speed;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, rx * Math.sin(view.pitch), 0, 0, 6.283);
    ctx.stroke();
    ctx.setLineDash([]);
  };

  function drawEffects(): void {
    const px = 600 / view.dist;
    for (let k = effects.length - 1; k >= 0; k--) {
      const e = effects[k];
      if (!e) continue;
      const t = (view.vt - e.from) / e.seconds;
      if (t >= 1 || t < 0) {
        effects.splice(k, 1);
        continue;
      }
      const p = rig.project(e.x, e.y, heights.standY(e.x, e.y));
      if (p[2] >= 1) continue;
      const sx = p[0];
      const sy = p[1];
      const fade = (1 - t).toFixed(2);
      if (e.kind === "puff" || e.kind === "ring" || e.kind === "spark") {
        const big = e.kind === "spark" ? 3.5 : e.kind === "ring" ? 1.4 : 0.7;
        ctx.strokeStyle = `${e.kind === "spark" ? "rgba(143,214,148," : e.kind === "ring" ? "rgba(245,184,65," : "rgba(244,239,227,"}${fade})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.ellipse(sx, sy, (0.2 + big * t) * px, (0.2 + big * t) * px * Math.sin(view.pitch), 0, 0, 6.283);
        ctx.stroke();
      } else if (e.kind === "heart") {
        ctx.globalAlpha = 1 - t;
        icon(icons.health, sx - 9, sy - 0.8 * px - 30 * t - 9, 18);
        ctx.globalAlpha = 1;
      } else if (!view.calm) {
        // a bolt: a jagged line from the strike up out of the picture
        ctx.strokeStyle = `rgba(244,239,227,${fade})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        let bx = sx;
        let by = sy;
        ctx.moveTo(bx, by);
        for (let n = 1; n <= 8; n++) {
          bx += ((Math.imul(e.seed + n, 2654435761) >>> 26) - 31) * 0.6;
          by -= Math.max(40, view.height / 8);
          ctx.lineTo(bx, by);
        }
        ctx.stroke();
      }
    }
  }

  function bubbleFor(t: Track): BubbleKind | null {
    if (store.hunts.has(t.id) && t.act !== ACT.sleep && t.act !== ACT.eat) return "hunt";
    if (t.act === ACT.fight) return "fight";
    if (t.bits & CREATURE_BITS.hunted) return "fear";
    if (t.bits & CREATURE_BITS.poisoned) return "poison";
    if (t.bits & CREATURE_BITS.hurt) return "hurt";
    if (t.act === ACT.sleep) return "sleep";
    return null;
  }

  function drawAnimals(near: readonly Track[]): void {
    const { width: W, height: H, dist, vt } = view;
    let bubbles = 0;
    const labelled = new Set<number>();
    for (const t of near) {
      const p = rig.project(t.x, t.y, t.top);
      if (p[2] >= 1 || p[0] < -40 || p[1] < -40 || p[0] > W + 40 || p[1] > H + 40) continue;
      const sx = p[0];
      const sy = p[1];
      const star = t.contender >= 0;
      const hunt = store.hunts.get(t.id);
      const prey = hunt ? store.tracks.get(hunt.preyId) : undefined;
      if (prey?.visible && prey.deadFor < 0) {
        const q = rig.project(prey.x, prey.y, heights.groundY(prey.x, prey.y) + 0.3);
        const big = star || prey.contender >= 0;
        if (q[2] < 1) {
          ctx.setLineDash([5, 6]);
          ctx.lineDashOffset = -vt * 30;
          ctx.strokeStyle = big ? "rgba(245,184,65,.85)" : "rgba(228,87,46,.55)";
          ctx.lineWidth = big ? 2.4 : 1.5;
          ctx.beginPath();
          ctx.moveTo(sx, sy + 8);
          ctx.lineTo(q[0], q[1]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      const k = bubbleFor(t);
      if (k === "sleep") {
        if (dist < 40) label("z z", sx + Math.sin(vt * 2 + t.id) * 3, sy - 4, "rgba(127,209,222,.9)", 11);
      } else if (
        k &&
        bubbles < 60 &&
        dist < 60 &&
        (k === "hunt" || k === "fight" || star || t.id === view.followId || t.id % 3 === 0)
      ) {
        bubble(sx, sy, k);
        bubbles++;
      }
      if (star) {
        const name = store.contenderNameByIndex(t.contender);
        if (name) {
          const top = sy - (k && k !== "sleep" ? 30 : 6) + Math.sin(vt * 2.2 + t.id) * 2;
          icon(icons.crown, sx - 9, top - 30, 18);
          label(name, sx, top, AMBER);
          labelled.add(t.contender);
        }
      }
      if (t.id === view.followId) {
        const g = rig.project(t.x, t.y, heights.standY(t.x, t.y) + 0.05);
        dashedEllipse(g[0], g[1], Math.max(14, 520 / dist), BONE, [8, 6], 14);
      }
    }
    // Contenders this browser is not drawing as themselves (zoomed far out, or off in a chunk it is not sent) still get their name
    for (const c of store.ui.get("contenders")) {
      if (!c.alive || labelled.has(c.index)) continue;
      const at = store.locate(c.creatureId);
      if (at?.track.visible !== true || store.tracks.get(c.creatureId)?.visible) continue;
      const p = rig.project(at.x, at.y, heights.standY(at.x, at.y) + 0.9);
      if (p[2] >= 1 || p[0] < -40 || p[1] < -40 || p[0] > W + 40 || p[1] > H + 40) continue;
      icon(icons.crown, p[0] - 8, p[1] - 30, 16);
      label(c.name, p[0], p[1], AMBER, 11);
    }
  }

  function drawArrows(): void {
    arrows.length = 0;
    const { width: W, height: H, vt } = view;
    const cx = W / 2;
    const cy = H / 2;
    const hot = store.ui.get("hot");
    for (let k = 0; k < hot.length && k < 3; k++) {
      const h = hot[k];
      if (!h) continue;
      const live = h.creatureId === null ? null : store.locate(h.creatureId);
      const x = live ? live.x : h.x;
      const y = live ? live.y : h.y;
      const p = rig.project(x, y, heights.groundY(x, y));
      let sx = p[0];
      let sy = p[1];
      if (p[2] >= 1) {
        // behind the camera: the projection is mirrored, so point the other way
        sx = W - sx;
        sy = H * 2;
      } else if (sx >= 0 && sx <= W && sy >= 0 && sy <= H) continue;
      const dx = sx - cx;
      const dy = sy - cy;
      const t = Math.min((cx - 36) / Math.abs(dx || 1e-6), (dy > 0 ? cy - 76 : cy - 66) / Math.abs(dy || 1e-6));
      const px = cx + dx * t;
      const py = cy + dy * t;
      const pulse = view.calm ? 1 : 1 + 0.08 * Math.sin(vt * 5 + k);
      ctx.save();
      ctx.translate(px, py);
      ctx.scale(pulse, pulse);
      ctx.fillStyle = k === 0 ? AMBER : "rgba(244,239,227,.94)";
      ctx.strokeStyle = "rgba(18,24,27,.7)";
      ctx.lineWidth = 2;
      ctx.rotate(Math.atan2(dy, dx));
      ctx.beginPath();
      ctx.moveTo(26, 0);
      ctx.lineTo(11, -10);
      ctx.lineTo(11, 10);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 14, 0, 6.283);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = INK;
      ctx.font = "700 13px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(String(k + 1), px, py + 4.5);
      arrows.push(px, py, k);
    }
  }

  return {
    resize() {
      canvas.width = Math.round(view.width * view.dpr);
      canvas.height = Math.round(view.height * view.dpr);
    },
    addEffect(kind, x, y, seconds) {
      if (effects.length > 80) effects.shift();
      effects.push({ kind, x, y, from: view.vt, seconds, seed: (Math.random() * 1e6) | 0 });
    },
    hitArrow(sx, sy) {
      for (let n = 0; n < arrows.length; n += 3) {
        if (Math.hypot((arrows[n] ?? 0) - sx, (arrows[n + 1] ?? 0) - sy) < 26) return arrows[n + 2] ?? -1;
      }
      return -1;
    },
    draw(near, moment) {
      const { width: W, height: H, dist, dpr } = view;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      drawEffects();
      drawAnimals(near);
      if (dist < 420) {
        for (const m of stage.landmarks) {
          const p = rig.project(m.x, m.y, heights.groundY(m.x, m.y) + (m.type === "old-kapok" ? 9.4 : 3.4));
          if (p[2] < 1 && p[0] > -80 && p[1] > -20 && p[0] < W + 80 && p[1] < H + 20)
            label(m.name, p[0], p[1], BONE, 12);
        }
      }
      // where a drop that is still falling will land
      for (const it of store.items.values()) {
        if (it.kind !== 0 || view.tick >= it.landsAtTick) continue;
        const p = rig.project(it.x, it.y, heights.standY(it.x, it.y));
        if (p[2] < 1) dashedEllipse(p[0], p[1], Math.max(8, 500 / dist), AMBER, [6, 5], 20);
      }
      // this spectator's own drop while the server has not answered yet: a pale marker, not a crate
      for (const p of store.ui.get("pending")) {
        if (p.kind !== "drop" || p.x === undefined || p.y === undefined) continue;
        const s = rig.project(p.x, p.y, heights.standY(p.x, p.y));
        if (s[2] < 1) dashedEllipse(s[0], s[1], Math.max(8, 400 / dist), BONE, [3, 5], 8);
      }
      drawArrows();
      if (moment) {
        const left = moment.until + 500 - view.now;
        if (left > 0) {
          const k = Math.min(1, (view.now - moment.from) / 250, left / 500);
          const bar = H * 0.075 * k;
          ctx.fillStyle = "rgba(8,12,14,.92)";
          ctx.fillRect(0, 0, W, bar);
          ctx.fillRect(0, H - bar, W, bar);
          ctx.globalAlpha = Math.max(0, k);
          // just above the lower bar: the "go to the action" bar sits over the bar itself
          label(moment.text, W / 2, H - bar - 14, AMBER, Math.min(22, 13 + W / 120));
          ctx.globalAlpha = 1;
        }
      }
    },
  };
}
