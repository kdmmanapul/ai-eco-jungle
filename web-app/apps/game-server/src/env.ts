import { z } from "zod";

// Environment variables are a trust boundary: parse them once, here.
// Names are in documentation/canon.md section 9; the database and Claude variables arrive with the phases that use them.
const schema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(4000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  /** The browser origin allowed to connect. */
  WEB_ORIGIN: z.string().default("http://localhost:3000"),
  /** Any text; it is hashed into the number the engine starts from. */
  WORLD_SEED: z.string().min(1).default("season-one"),
  /** Tiles per side. 500 in production; a smaller world starts faster when working locally. */
  WORLD_SIZE: z.coerce.number().int().min(50).max(500).default(500),
});

export type Env = z.infer<typeof schema>;

/** Turns the seed text into a whole number, the same way every time. */
export function seedFromText(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function readEnv(source: Record<string, string | undefined> = process.env): Env {
  return schema.parse(source);
}
