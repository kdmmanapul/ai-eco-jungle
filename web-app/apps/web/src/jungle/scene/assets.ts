import { z } from "zod";

// The list of model, texture and sound files, written by scripts/sync-assets.mjs into public/assets/manifest.json.
// Every file in it is optional at run time: whatever fails to load is drawn (or played) from its code-built fallback.

/** Where the synced art is served from. Paths in the manifest are relative to this. */
export const ASSET_BASE = "/assets/";

const modelOptions = z.object({
  file: z.string(),
  /** Scale the model so it is this long (or this tall), in tiles, and stand it on the ground. */
  length: z.number().optional(),
  height: z.number().optional(),
  scale: z.number().optional(),
  sink: z.number().optional(),
  ground: z.boolean().optional(),
  /** Degrees to turn it so that it faces +X, and to lay down a model that came standing on end. */
  turn: z.number().optional(),
  tip: z.number().optional(),
  /** How a model that came as one fused piece moves: on four legs, or by flapping. */
  walk: z.enum(["four", "wings"]).optional(),
  cuts: z
    .object({
      legTop: z.number().optional(),
      legOut: z.number().optional(),
      tail: z.number().optional(),
      head: z.number().optional(),
      wing: z.number().optional(),
    })
    .optional(),
  slither: z.boolean().optional(),
});
export type ModelOptions = z.infer<typeof modelOptions>;

const manifestSchema = z.object({
  models: z.record(z.string(), modelOptions),
  textures: z.object({
    ground: z.record(z.string(), z.string()),
    bark: z.string(),
    leaves: z.string(),
    average: z.record(z.string(), z.array(z.number())),
  }),
  audio: z.object({ sounds: z.record(z.string(), z.string()), music: z.record(z.string(), z.string()) }),
});
export type AssetManifest = z.infer<typeof manifestSchema>;

export function assetUrl(file: string): string {
  return ASSET_BASE + file;
}

/** The manifest, or null when it is missing or malformed: the jungle is then drawn entirely from code. */
export async function loadManifest(): Promise<AssetManifest | null> {
  try {
    const response = await fetch(assetUrl("manifest.json"));
    if (!response.ok) return null;
    const parsed = manifestSchema.safeParse(await response.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Resolves to `fallback` if `work` has not finished in time, so a slow file never holds the jungle up. */
export function withTimeout<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}
