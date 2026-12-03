import * as THREE from "three";
import { type AssetManifest, assetUrl, withTimeout } from "./assets";
import { mulberry32 } from "./noise";
import type { Uniforms } from "./shader";

// Pictures for the ground, bark and leaves. The photographed ones are used when their files load; otherwise everything
// is drawn from the patterns made here from noise, which are needed either way (grain, bumps, clouds).

export interface Photos {
  readonly ground: Record<string, THREE.Texture>;
  readonly bark: THREE.Texture;
  readonly leaves: THREE.Texture;
  /** The average colour of each ground picture, 0-255. */
  readonly average: Record<string, number[]>;
}

const GROUND_KINDS = ["jungle", "grass", "mud", "rock", "swamp", "sand"] as const;
const PHOTO_TIMEOUT_MS = 15_000;

/** The photographed textures, or null if any of them could not be loaded in time: the jungle then uses generated patterns. */
export async function loadPhotos(manifest: AssetManifest | null): Promise<Photos | null> {
  if (!manifest) return null;
  const files = manifest.textures;
  const loader = new THREE.TextureLoader();
  const made: THREE.Texture[] = [];
  const get = async (file: string, repeat: boolean) => {
    const t = await loader.loadAsync(assetUrl(file));
    made.push(t);
    t.colorSpace = THREE.SRGBColorSpace;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    return t;
  };
  const work = (async (): Promise<Photos | null> => {
    const ground: Record<string, THREE.Texture> = {};
    await Promise.all(
      GROUND_KINDS.map(async (kind) => {
        const file = files.ground[kind];
        if (!file) throw new Error(`the manifest lists no ${kind} picture`);
        ground[kind] = await get(file, true);
      }),
    );
    const [bark, leaves] = await Promise.all([get(files.bark, true), get(files.leaves, false)]);
    return { ground, bark, leaves, average: files.average };
  })();
  const photos = await withTimeout(
    work.catch((error: unknown) => {
      console.warn("The texture pictures could not be loaded. Drawing with generated patterns instead.", error);
      return null;
    }),
    PHOTO_TIMEOUT_MS,
    null,
  );
  if (!photos) for (const t of made) t.dispose();
  return photos;
}

export function disposePhotos(photos: Photos | null): void {
  if (!photos) return;
  for (const t of Object.values(photos.ground)) t.dispose();
  photos.bark.dispose();
  photos.leaves.dispose();
}

/** Smooth noise that repeats at the edges. */
function tileNoise(size: number, cells: number, seed: number): Float32Array {
  const r = mulberry32(seed);
  const lat = new Float32Array(cells * cells);
  for (let i = 0; i < lat.length; i++) lat[i] = r();
  const out = new Float32Array(size * size);
  const k = cells / size;
  const l = (i: number) => lat[i] ?? 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fx = x * k;
      const fy = y * k;
      const x0 = fx | 0;
      const y0 = fy | 0;
      const u = fx - x0;
      const v = fy - y0;
      const su = u * u * (3 - 2 * u);
      const sv = v * v * (3 - 2 * v);
      const x1 = (x0 + 1) % cells;
      const y1 = (y0 + 1) % cells;
      const a = l(y0 * cells + x0);
      const b = l(y0 * cells + x1);
      const c = l(y1 * cells + x0);
      const d = l(y1 * cells + x1);
      out[y * size + x] = a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv;
    }
  }
  return out;
}

/** Several sizes of that noise added up, spread to fill 0..1. */
function tileFbm(size: number, startCells: number, octaves: number, seed: number, stretch = 1.9): Float32Array {
  const out = new Float32Array(size * size);
  let amp = 0.5;
  let norm = 0;
  let cells = startCells;
  for (let o = 0; o < octaves && cells <= size / 2; o++, cells *= 2, amp *= 0.5) {
    const n = tileNoise(size, cells, seed + o * 101);
    for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) + (n[i] ?? 0) * amp;
    norm += amp;
  }
  for (let i = 0; i < out.length; i++) out[i] = Math.max(0, Math.min(1, ((out[i] ?? 0) / norm - 0.5) * stretch + 0.5));
  return out;
}

/** 0 on the walls of a repeating pattern of cells, rising inside them: the cracks in mud and rock. */
function tileCells(size: number, cells: number, seed: number): Float32Array {
  const r = mulberry32(seed);
  const px = new Float32Array(cells * cells);
  const py = new Float32Array(cells * cells);
  for (let i = 0; i < px.length; i++) {
    px[i] = r();
    py[i] = r();
  }
  const out = new Float32Array(size * size);
  const k = cells / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fx = x * k;
      const fy = y * k;
      const cx = fx | 0;
      const cy = fy | 0;
      let d1 = 9;
      let d2 = 9;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const gx = cx + dx;
          const gy = cy + dy;
          const j = ((gy + cells) % cells) * cells + ((gx + cells) % cells);
          const ex = gx + (px[j] ?? 0) - fx;
          const ey = gy + (py[j] ?? 0) - fy;
          const d = Math.sqrt(ex * ex + ey * ey);
          if (d < d1) {
            d2 = d1;
            d1 = d;
          } else if (d < d2) d2 = d;
        }
      }
      out[y * size + x] = Math.min(1, (d2 - d1) * 2.2);
    }
  }
  return out;
}

function noiseTexture(data: Uint8Array, size: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** Makes the three noise textures every shader shares and puts them in the uniforms. Returns them for disposal. */
export function buildNoiseTextures(u: Uniforms): THREE.Texture[] {
  const S = 256;
  const grain = tileFbm(S, 32, 3, 11);
  const blotch = tileFbm(S, 4, 4, 23);
  const cells = tileCells(S, 14, 37);
  const speck = tileNoise(S, 64, 51);
  // red: fine grain · green: soft blotches · blue: cells · alpha: specks
  const d = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    d[i * 4] = (grain[i] ?? 0) * 255;
    d[i * 4 + 1] = (blotch[i] ?? 0) * 255;
    d[i * 4 + 2] = (cells[i] ?? 0) * 255;
    d[i * 4 + 3] = (speck[i] ?? 0) * 255;
  }
  const detail = noiseTexture(d, S);
  // bumps: a height field and which way its surface leans. It roughens the light on the ground and makes the ripples on the water.
  const hf = tileFbm(S, 8, 5, 71);
  const h = (i: number) => hf[i] ?? 0;
  const b = new Uint8Array(S * S * 4);
  const lean = (v: number) => Math.max(0, Math.min(255, 128 + v * 640));
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      b[i * 4] = lean(h(y * S + ((x + 1) % S)) - h(y * S + ((x + S - 1) % S)));
      b[i * 4 + 1] = lean(h(((y + 1) % S) * S + x) - h(((y + S - 1) % S) * S + x));
      b[i * 4 + 2] = h(i) * 255;
      b[i * 4 + 3] = 255;
    }
  }
  const bump = noiseTexture(b, S);
  const cf = tileFbm(S, 4, 5, 97, 2.3);
  const c = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    const v = (cf[i] ?? 0) * 255;
    c[i * 4] = v;
    c[i * 4 + 1] = v;
    c[i * 4 + 2] = v;
    c[i * 4 + 3] = 255;
  }
  const cloud = noiseTexture(c, S);
  u.detail.value = detail;
  u.bump.value = bump;
  u.cloudTex.value = cloud;
  return [detail, bump, cloud];
}
