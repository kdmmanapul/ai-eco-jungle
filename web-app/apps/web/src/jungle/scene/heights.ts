import { type Ground, T_ROCK, T_WATER } from "../net/ground";
import { at, type Noise } from "./noise";

// The shape of the land: one height per tile corner, worked out from the tiles' levels and the season seed. Every
// spectator gets the same hills, and everything that stands or walks on the ground asks `groundY` for its height.

/** Height of one elevation level. */
export const LV_H = 0.9;
/** A river runs this far below its banks. */
export const WATER_DROP = 0.14;
/** The Flood stands this deep over the ground it has taken. */
export const FLOOD_RISE = 0.3;

export class Heights {
  /** Tiles per side. */
  readonly n: number;
  /** Tile corners per side. */
  readonly hn: number;
  /** Height of the ground at every tile corner. */
  readonly hgt: Float32Array;
  /** The flood level being drawn: a tile is under water when its flood key is at or below it. */
  floodLevel = 0;

  constructor(
    readonly ground: Ground,
    noise: Noise,
  ) {
    const N = ground.size;
    const HN = N + 1;
    this.n = N;
    this.hn = HN;
    const { terrain, elevation, waterDist } = ground;
    const clampN = (v: number, hi: number) => Math.max(0, Math.min(hi, v));

    // each tile's own height: its level, lower for a river bed (deeper away from the banks), a little higher for rock
    const th = new Float32Array(N * N);
    const deep = new Uint8Array(N * N);
    for (let i = 0; i < N * N; i++) deep[i] = terrain[i] === T_WATER ? 1 : 0;
    for (let k = 1; k < 4; k++) {
      for (let z = 1; z < N - 1; z++) {
        for (let x = 1; x < N - 1; x++) {
          const i = z * N + x;
          if (
            deep[i] === k &&
            at(deep, i - 1) >= k &&
            at(deep, i + 1) >= k &&
            at(deep, i - N) >= k &&
            at(deep, i + N) >= k
          )
            deep[i] = k + 1;
        }
      }
    }
    for (let i = 0; i < N * N; i++) {
      const t = terrain[i];
      th[i] =
        at(elevation, i) * LV_H + (t === T_WATER ? -WATER_DROP - 0.14 - 0.17 * at(deep, i) : t === T_ROCK ? 0.16 : 0);
    }
    // a corner is the average of the tiles round it; smoothing the corners once more turns the steps between levels into slopes
    const raw = new Float32Array(HN * HN);
    const tile = (x: number, z: number) => at(th, clampN(z, N - 1) * N + clampN(x, N - 1));
    for (let z = 0; z < HN; z++) {
      for (let x = 0; x < HN; x++)
        raw[z * HN + x] = (tile(x - 1, z - 1) + tile(x, z - 1) + tile(x - 1, z) + tile(x, z)) / 4;
    }
    const hgt = new Float32Array(HN * HN);
    const corner = (x: number, z: number) => at(raw, clampN(z, N) * HN + clampN(x, N));
    for (let z = 0; z < HN; z++) {
      for (let x = 0; x < HN; x++) {
        hgt[z * HN + x] =
          (corner(x, z) * 4 +
            (corner(x - 1, z) + corner(x + 1, z) + corner(x, z - 1) + corner(x, z + 1)) * 2 +
            corner(x - 1, z - 1) +
            corner(x + 1, z - 1) +
            corner(x - 1, z + 1) +
            corner(x + 1, z + 1)) /
          16;
      }
    }
    // gentle rises and hollows away from the water, rougher on rock; then the banks are held at the water's edge so a river is as wide as its tiles
    for (let z = 0; z < HN; z++) {
      for (let x = 0; x < HN; x++) {
        let dist = 0;
        let rock = 0;
        let wetTop = 99;
        let land = 0;
        for (let dz = -1; dz <= 0; dz++) {
          for (let dx = -1; dx <= 0; dx++) {
            const j = clampN(z + dz, N - 1) * N + clampN(x + dx, N - 1);
            dist += at(waterDist, j);
            if (terrain[j] === T_ROCK) rock++;
            if (terrain[j] === T_WATER) wetTop = Math.min(wetTop, at(elevation, j) * LV_H - WATER_DROP);
            else land++;
          }
        }
        const far = Math.max(0, Math.min(1, (dist / 4 - 0.6) / 3.5));
        const c = z * HN + x;
        let h =
          at(hgt, c) +
          far *
            ((noise.fbm(x / 17 + 40, z / 17 + 90, 3) - 0.38) * 0.5 +
              (noise.vnoise(x / 2.7 + 9, z / 2.7 + 5) - 0.5) * 0.1) +
          (rock / 4) * (Math.abs(noise.vnoise(x / 3.3 + 70, z / 3.3 + 20) - 0.5) * 1.3 + 0.05);
        // the bank starts under water, so the waterline falls a little way into the land tiles and wanders; a one-tile pool still has some depth
        if (wetTop < 99 && land > 0)
          h = Math.min(h, wetTop - (land === 3 ? 0.22 : 0.1) + (noise.vnoise(x / 1.7 + 3, z / 1.7 + 8) - 0.5) * 0.14);
        else if (wetTop < 99) h = Math.min(h, wetTop - 0.18);
        hgt[c] = h;
      }
    }
    this.hgt = hgt;
  }

  /** Height at a tile corner, held at the edge of the map. */
  corner(x: number, z: number): number {
    const n = this.n;
    return at(this.hgt, Math.max(0, Math.min(n, z)) * this.hn + Math.max(0, Math.min(n, x)));
  }

  /** The height of the ground at any point: the same two flat triangles per tile that are drawn. */
  groundY(x: number, z: number): number {
    const N = this.n;
    const HN = this.hn;
    const h = this.hgt;
    const cx = x < 0 ? 0 : Math.min(x, N);
    const cz = z < 0 ? 0 : Math.min(z, N);
    const x0 = Math.min(N - 1, cx | 0);
    const z0 = Math.min(N - 1, cz | 0);
    const fx = cx - x0;
    const fz = cz - z0;
    const i = z0 * HN + x0;
    const a = at(h, i);
    const d = at(h, i + HN + 1);
    if (fx > fz) {
      const b = at(h, i + 1);
      return a + (b - a) * fx + (d - b) * fz;
    }
    const c = at(h, i + HN);
    return a + (c - a) * fz + (d - c) * fx;
  }

  private tileAt(x: number, z: number): number {
    const N = this.n;
    const tx = x < 0 ? 0 : x >= N ? N - 1 : x | 0;
    const tz = z < 0 ? 0 : z >= N ? N - 1 : z | 0;
    return tz * N + tx;
  }

  terrainAt(x: number, z: number): number {
    return at(this.ground.terrain, this.tileAt(x, z));
  }

  waterDistAt(x: number, z: number): number {
    return at(this.ground.waterDist, this.tileAt(x, z));
  }

  regionAt(x: number, z: number): number {
    return at(this.ground.region, this.tileAt(x, z));
  }

  /** True where The Flood has reached. */
  floodedAt(x: number, z: number): boolean {
    return this.floodLevel > 0 && at(this.ground.floodKey, this.tileAt(x, z)) <= this.floodLevel;
  }

  /** The height of the water surface over this point, or -99 where the ground is dry. */
  wetTop(x: number, z: number): number {
    const i = this.tileAt(x, z);
    const water = this.ground.terrain[i] === T_WATER;
    const lv = at(this.ground.elevation, i) * LV_H;
    if (this.floodLevel > 0 && (water || at(this.ground.floodKey, i) <= this.floodLevel)) return lv + FLOOD_RISE;
    return water ? lv - WATER_DROP : -99;
  }

  /** Where something stands: on the ground, or on the water if it floats there. */
  standY(x: number, z: number): number {
    return Math.max(this.groundY(x, z), this.wetTop(x, z));
  }
}
