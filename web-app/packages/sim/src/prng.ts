// The seeded random number generator (simulation rules, "Randomness"). One stream per subsystem, each derived from the
// world seed and a fixed label, so a new random call in one subsystem does not shift what another sees.
// A stream's whole state is four whole numbers kept in `world.rng`, so every snapshot carries it.

export const STREAMS = [
  "worldgen",
  "decisions",
  "interactions",
  "life",
  "flora",
  "weather",
  "drops",
  "director",
] as const;
export type StreamName = (typeof STREAMS)[number];

/** Four 32-bit numbers: the state of one sfc32 generator. */
export type RngState = [number, number, number, number];

function hashLabel(label: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < label.length; i++) h = Math.imul(h ^ label.charCodeAt(i), 0x01000193);
  return h | 0;
}

/** A fresh stream for this seed and label. */
export function makeStream(seed: number, label: string): RngState {
  const state: RngState = [seed | 0, hashLabel(label), 0x9e3779b9 | 0, 1];
  for (let i = 0; i < 16; i++) nextU32(state);
  return state;
}

export function makeStreams(seed: number): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const name of STREAMS) out[name] = makeStream(seed, name);
  return out;
}

/** Reads a stream back out of `world.rng`, checking it has the four numbers a generator needs. */
export function streamOf(rng: Record<string, number[]>, name: StreamName): RngState {
  const state = rng[name];
  if (state === undefined || state.length !== 4) throw new Error(`World has no random stream "${name}"`);
  // safe: the length was checked on the line above, so this array is the four-number state
  return state as RngState;
}

/** The next 32-bit number (0 to 4,294,967,295). sfc32 by Chris Doty-Humphrey. */
export function nextU32(s: RngState): number {
  const a = s[0];
  const b = s[1];
  const c = s[2];
  const d = s[3];
  const t = (((a + b) | 0) + d) | 0;
  s[3] = (d + 1) | 0;
  s[0] = b ^ (b >>> 9);
  s[1] = (c + (c << 3)) | 0;
  s[2] = (((c << 21) | (c >>> 11)) + t) | 0;
  return t >>> 0;
}

/** A whole number from 0 to n - 1. */
export function randInt(s: RngState, n: number): number {
  return Math.floor((nextU32(s) * n) / 4294967296);
}

/** A whole number from lo to hi, both included. */
export function randRange(s: RngState, lo: number, hi: number): number {
  return hi <= lo ? lo : lo + randInt(s, hi - lo + 1);
}

/** True `permille` times in a thousand. */
export function chance(s: RngState, permille: number): boolean {
  return permille > 0 && randInt(s, 1000) < permille;
}

/** A number from 0 up to (not including) 1, for world generation only. Division by a power of two is exact. */
export function randUnit(s: RngState): number {
  return nextU32(s) / 4294967296;
}
