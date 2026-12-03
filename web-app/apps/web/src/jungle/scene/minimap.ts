import { FLORA_IDS } from "@ecofight/shared";
import { T_WATER } from "../net/ground";
import type { WorldStore } from "../net/world-store";
import { at } from "./noise";
import type { Stage } from "./stage";

// The map in the corner: the whole jungle as a picture, one pixel per tile, laid out as a diamond the way the default
// camera sees it, with the Contenders, the landmarks and the camera marked. Ported from assets/world-demo.

/** The colour of each kind of ground, in the order of TERRAIN_IDS. */
const TILE_RGB: readonly (readonly [number, number, number])[] = [
  [84, 122, 52],
  [98, 176, 104],
  [35, 150, 176],
  [140, 104, 72],
  [123, 130, 140],
  [96, 116, 78],
];
const F_KAPOK = FLORA_IDS.indexOf("kapok-tree") + 1;
const F_FIG = FLORA_IDS.indexOf("fig-tree") + 1;
const F_BAMBOO = FLORA_IDS.indexOf("bamboo") + 1;
const F_BERRY = FLORA_IDS.indexOf("berry-bush") + 1;
const F_GLOW = FLORA_IDS.indexOf("glowcap") + 1;
/** The canvas's own size; CSS scales it. */
const MAP_W = 400;
const MAP_H = 200;

export interface Minimap {
  /** The canvas to paint on (it is resized to the map's own size), or null when the panel is closed. */
  attach(canvas: HTMLCanvasElement | null): void;
  /** Repaints the ground for a new flood level. */
  setFlood(level: number): void;
  draw(): void;
  /** The place in the jungle under a point on the map, given as fractions of its width and height. */
  place(u: number, v: number): [number, number];
}

export function buildMinimap(stage: Stage, store: WorldStore): Minimap {
  const { ground, heights, noise, view } = stage;
  const N = ground.size;
  const { terrain, elevation, flora, floodKey } = ground;

  // one pixel per tile, coloured by its ground and shaded by what grows on it and how the land rises
  const base = new Uint8ClampedArray(N * N * 4);
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const i = r * N + c;
      const t = at(terrain, i);
      const rgb = TILE_RGB[t] ?? TILE_RGB[0] ?? [0, 0, 0];
      const f = flora[i];
      let shade = 0.92 + (noise.hash2(c + 5, r + 3) & 31) / 255;
      if (f === F_KAPOK || f === F_FIG) shade *= 0.62;
      else if (f === F_BAMBOO || f === F_BERRY) shade *= 0.82;
      if (t === T_WATER) shade = 0.85 + (noise.hash2(c, r) & 15) / 120;
      let red = rgb[0] * shade;
      let green = rgb[1] * shade;
      let blue = rgb[2] * shade;
      if (f === F_GLOW) {
        red = 92;
        green = 225;
        blue = 198;
      }
      // relief: higher ground is lighter, the foot of a cliff is dark, its rim catches the light
      const lv = at(elevation, i);
      let k = 1 + lv * 0.07;
      if ((c > 0 && at(elevation, i - 1) > lv) || (r > 0 && at(elevation, i - N) > lv)) k *= 0.72;
      else if ((c < N - 1 && at(elevation, i + 1) < lv) || (r < N - 1 && at(elevation, i + N) < lv)) k *= 1.12;
      base[i * 4] = red * k;
      base[i * 4 + 1] = green * k;
      base[i * 4 + 2] = blue * k;
      base[i * 4 + 3] = 255;
    }
  }
  const tiles = document.createElement("canvas");
  tiles.width = tiles.height = N;
  const diamond = document.createElement("canvas");
  diamond.width = MAP_W;
  diamond.height = MAP_H;
  let target: HTMLCanvasElement | null = null;

  function paint(level: number): void {
    const g = tiles.getContext("2d");
    const d = diamond.getContext("2d");
    if (!g || !d) return;
    const img = g.createImageData(N, N);
    img.data.set(base);
    if (level > 0) {
      for (let i = 0; i < N * N; i++) {
        if (at(floodKey, i) > level || terrain[i] === T_WATER) continue;
        img.data[i * 4] = 58;
        img.data[i * 4 + 1] = 160;
        img.data[i * 4 + 2] = 184;
      }
    }
    g.putImageData(img, 0, 0);
    d.setTransform(1, 0, 0, 1, 0, 0);
    d.clearRect(0, 0, MAP_W, MAP_H);
    d.imageSmoothingQuality = "high";
    // the square of tiles, turned 45 degrees and squashed: x runs down to the right, y down to the left
    d.setTransform(MAP_W / 2 / N, MAP_H / 2 / N, -MAP_W / 2 / N, MAP_H / 2 / N, MAP_W / 2, 0);
    d.drawImage(tiles, 0, 0);
  }
  paint(heights.floodLevel);

  const mapX = (x: number, y: number) => ((x - y) * (MAP_W / 2)) / N + MAP_W / 2;
  const mapY = (x: number, y: number) => ((x + y) * (MAP_H / 2)) / N;

  return {
    attach(canvas) {
      target = canvas;
      if (canvas) {
        canvas.width = MAP_W;
        canvas.height = MAP_H;
      }
    },
    setFlood: paint,
    place(u, v) {
      const a = ((u * MAP_W - MAP_W / 2) * N) / (MAP_W / 2);
      const b = (v * MAP_H * N) / (MAP_H / 2);
      return [Math.max(0, Math.min(N, (a + b) / 2)), Math.max(0, Math.min(N, (b - a) / 2))];
    },
    draw() {
      const g = target?.getContext("2d");
      if (!g) return;
      g.clearRect(0, 0, MAP_W, MAP_H);
      g.drawImage(diamond, 0, 0);
      g.fillStyle = "#F5B841";
      for (const c of store.ui.get("contenders")) {
        if (!c.alive) continue;
        const where = store.locate(c.creatureId);
        if (where) g.fillRect(mapX(where.x, where.y) - 3, mapY(where.x, where.y) - 3, 6, 6);
      }
      g.fillStyle = "#F4EFE3";
      for (const m of stage.landmarks) g.fillRect(mapX(m.x, m.y) - 1.5, mapY(m.x, m.y) - 1.5, 3, 3);
      const r = Math.max(5, (view.dist * 0.9 * (MAP_W / 2)) / N);
      g.strokeStyle = "#F4EFE3";
      g.lineWidth = 2;
      g.beginPath();
      g.ellipse(mapX(view.tgtX, view.tgtZ), mapY(view.tgtX, view.tgtZ), r, r * 0.5, 0, 0, 6.283);
      g.stroke();
    },
  };
}
