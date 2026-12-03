import { TERRAIN_IDS, WORLD } from "@ecofight/shared";

// The ground of a season: fetched once over HTTP from the game server, because it never changes while the season runs
// (documentation/architecture/realtime-protocol.md, `world:snapshot`).

export const T_JUNGLE = TERRAIN_IDS.indexOf("jungle-floor");
export const T_GRASS = TERRAIN_IDS.indexOf("grass");
export const T_WATER = TERRAIN_IDS.indexOf("water");
export const T_MUD = TERRAIN_IDS.indexOf("mud");
export const T_ROCK = TERRAIN_IDS.indexOf("rock");
export const T_SWAMP = TERRAIN_IDS.indexOf("swamp");

/** The file holds this many one-byte-per-tile layers, back to back. */
const GRID_LAYERS = 5;
/** A flood key is `elevation * 60 + distance to water` on land (packages/sim worldgen), so the distance can be read back. */
const FLOOD_KEYS_PER_LEVEL = 60;

export interface Ground {
  /** Tiles per side. */
  readonly size: number;
  readonly seed: number;
  /** Index into TERRAIN_IDS. */
  readonly terrain: Uint8Array;
  /** 0 to 3. */
  readonly elevation: Uint8Array;
  /** Index into REGION_IDS. */
  readonly region: Uint8Array;
  /** 0 for none, otherwise the index into FLORA_IDS plus 1. */
  readonly flora: Uint8Array;
  /** A tile is under The Flood when this is at or below the flood level. */
  readonly floodKey: Uint8Array;
  /** Steps to the nearest water tile (0 on water, capped at 59). */
  readonly waterDist: Uint8Array;
  /** 1 where a landmark stands: nothing else is drawn there. */
  readonly clear: Uint8Array;
}

export interface LandmarkPlace {
  readonly type: string;
  readonly name: string;
  /** In tiles. */
  readonly x: number;
  readonly y: number;
}

export class GroundError extends Error {
  readonly code = "GROUND_UNAVAILABLE";
}

export function decodeGround(
  bytes: Uint8Array,
  size: number,
  seed: number,
  landmarks: readonly LandmarkPlace[],
): Ground {
  const n = size * size;
  if (bytes.length !== n * GRID_LAYERS)
    throw new GroundError(`the ground file holds ${bytes.length} bytes, expected ${n * GRID_LAYERS}`);
  const terrain = bytes.subarray(0, n);
  const elevation = bytes.subarray(n, n * 2);
  const floodKey = bytes.subarray(n * 4, n * 5);
  const waterDist = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    waterDist[i] =
      terrain[i] === T_WATER ? 0 : Math.max(0, (floodKey[i] ?? 0) - (elevation[i] ?? 0) * FLOOD_KEYS_PER_LEVEL);
  }
  const clear = new Uint8Array(n);
  for (const m of landmarks) {
    const c = Math.floor(m.x);
    const r = Math.floor(m.y);
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const x = c + dc;
        const y = r + dr;
        if (x >= 0 && y >= 0 && x < size && y < size) clear[y * size + x] = 1;
      }
    }
  }
  return {
    size,
    seed,
    terrain,
    elevation,
    region: bytes.subarray(n * 2, n * 3),
    flora: bytes.subarray(n * 3, n * 4),
    floodKey,
    waterDist,
    clear,
  };
}

export async function fetchGround(
  gameUrl: string,
  gridUrl: string,
  size: number,
  seed: number,
  landmarks: readonly LandmarkPlace[],
  signal: AbortSignal,
): Promise<Ground> {
  // the browser undoes the gzip itself (content-encoding), so what arrives here is the plain layers
  const response = await fetch(new URL(gridUrl, gameUrl), { signal });
  if (!response.ok) throw new GroundError(`the ground file answered ${response.status}`);
  return decodeGround(new Uint8Array(await response.arrayBuffer()), size, seed, landmarks);
}

/** Chunks along one side of the map. */
export function chunksPerSide(size: number): number {
  return Math.ceil(size / WORLD.chunkSize);
}
