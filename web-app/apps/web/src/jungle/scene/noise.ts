// Repeatable randomness. Everything that shapes the land comes from these and the season seed, never from
// Math.random or the clock, so every spectator gets the same hills (documentation/claude/rules/frontend.md).

/** Reads a number out of an array, with 0 for a slot that is not there. Keeps the number crunching below readable. */
export function at(list: ArrayLike<number>, index: number): number {
  return list[index] ?? 0;
}

/** A small generator: the same seed gives the same run of numbers (0 to 1) on every machine. */
export function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Noise {
  /** A whole number that depends only on the two inputs and the seed. */
  hash2(x: number, y: number): number;
  /** Smooth noise, 0 to 1. */
  vnoise(x: number, y: number): number;
  /** Several sizes of that noise added up, 0 to 1. */
  fbm(x: number, y: number, octaves: number): number;
}

export function createNoise(seed: number): Noise {
  const salt = Math.imul(seed, 2246822519);
  function hash2(x: number, y: number): number {
    let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + salt) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return (h ^ (h >>> 16)) >>> 0;
  }
  function vnoise(x: number, y: number): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    const a = hash2(xi, yi) / 4294967296;
    const b = hash2(xi + 1, yi) / 4294967296;
    const c = hash2(xi, yi + 1) / 4294967296;
    const d = hash2(xi + 1, yi + 1) / 4294967296;
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function fbm(x: number, y: number, octaves: number): number {
    let sum = 0;
    let amp = 0.5;
    let f = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * vnoise(x * f, y * f);
      norm += amp;
      amp *= 0.5;
      f *= 2.03;
    }
    return sum / norm;
  }
  return { hash2, vnoise, fbm };
}
