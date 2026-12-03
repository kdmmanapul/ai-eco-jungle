import { z } from "zod";

// Environment variables are a trust boundary: parse them once, here.
// Names and meanings: documentation/deployment/env-vars.md (and canon section 9).
const schema = z
  .object({
    PORT: z.coerce.number().int().min(0).max(65535).default(4000),
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    /** The one browser origin allowed to connect, with no trailing slash. It is also the issuer of game tokens. */
    WEB_ORIGIN: z.url().default("http://localhost:3000"),
    /**
     * A connection that keeps its session: Supabase's session-mode pooler (port 5432) or a direct connection, never the
     * transaction-mode pooler, because the single-instance lock lives in the session (ADR 0007).
     */
    DATABASE_URL: z.string().min(1).optional(),
    /** The database's root certificate (PEM), so TLS to Supabase is verified. Not needed for the local database. */
    DATABASE_CA_CERT: z
      .string()
      .min(1)
      .optional()
      // a certificate pasted on one line keeps its line breaks as the two characters backslash and n
      .transform((pem) => pem?.replaceAll("\\n", "\n")),
    /** Where the web app publishes the public keys that game tokens are checked against. */
    GAME_JWKS_URL: z.url().optional(),
    /** Unset: Old Kapok speaks from templates and no API calls are made. */
    ANTHROPIC_API_KEY: z.string().min(1).optional(),
    /** The owner's choice; nothing in the code may override it. */
    NARRATOR_MODEL: z.string().min(1).default("claude-opus-5-5"),
    NARRATOR_INTERVAL_SECONDS: z.coerce.number().int().min(15).max(3600).default(60),
    DIRECTOR_INTERVAL_SECONDS: z.coerce.number().int().min(60).max(7200).default(300),
    /** Any text; it is hashed into the number the engine starts from. Read only when a new season is created. */
    WORLD_SEED: z.string().min(1).default("season-one"),
    /** Tiles per side. 500 in production; a smaller world starts faster when working locally. */
    WORLD_SIZE: z.coerce.number().int().min(50).max(500).default(500),
    /** Canon allows 72 to 168. Shorter values are accepted outside production, to watch a whole season end to end. */
    SEASON_LENGTH_HOURS: z.coerce.number().min(0.5).max(168).default(120),
  })
  .superRefine((env, issue) => {
    const missing = (path: string, message: string) => issue.addIssue({ code: "custom", path: [path], message });
    if (env.WEB_ORIGIN.endsWith("/")) missing("WEB_ORIGIN", "must not end with a slash");
    if (env.NODE_ENV !== "production") return;
    // In production there is no watch-only fallback: without these the server could not know who anyone is or keep anything.
    if (!env.DATABASE_URL) missing("DATABASE_URL", "is required in production");
    if (env.DATABASE_URL && /:6543(?![0-9])/.test(env.DATABASE_URL))
      missing(
        "DATABASE_URL",
        "points at a transaction-mode pooler (port 6543); the world lock needs session mode (5432)",
      );
    if (!env.GAME_JWKS_URL) missing("GAME_JWKS_URL", "is required in production");
    if (env.SEASON_LENGTH_HOURS < 72) missing("SEASON_LENGTH_HOURS", "must be 72 to 168 in production");
    if (env.WORLD_SIZE !== 500) missing("WORLD_SIZE", "must be left at 500 in production");
  });

export type Env = z.infer<typeof schema>;

/** Turns seed text into a whole number, the same way every time. Each season's seed is the text plus the season number. */
export function seedFromText(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Throws with a message naming every variable that is missing or malformed. */
export function readEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = schema.safeParse(source);
  if (parsed.success) return parsed.data;
  const problems = parsed.error.issues.map((i) => `${i.path.join(".") || "environment"}: ${i.message}`).join("; ");
  throw new Error(`Bad environment: ${problems}`);
}
