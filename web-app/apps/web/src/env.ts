import { z } from "zod";

// Environment variables are a trust boundary: parse them once, here (documentation/deployment/env-vars.md).
// Only NEXT_PUBLIC_* values may be read in code that runs in the browser, and Next.js inlines those at build time,
// so each one must be named in full below rather than read through a loop.

const publicSchema = z.object({
  /** The game server the browser connects to. */
  NEXT_PUBLIC_GAME_WS_URL: z.url().default("http://localhost:4000"),
});
export const publicEnv = publicSchema.parse({ NEXT_PUBLIC_GAME_WS_URL: process.env.NEXT_PUBLIC_GAME_WS_URL });

const serverSchema = z.object({
  /** On Supabase, the transaction-mode pooler (port 6543) suits the web app: it only runs short queries (ADR 0007). */
  DATABASE_URL: z.string().min(1),
  /** The database's root certificate (PEM), so TLS to Supabase is verified. Not needed for the local database. */
  DATABASE_CA_CERT: z
    .string()
    .min(1)
    .optional()
    // a certificate pasted on one line keeps its line breaks as the two characters backslash and n
    .transform((pem) => pem?.replaceAll("\\n", "\n")),
  BETTER_AUTH_SECRET: z.string().min(32),
  /** The site's own public address, with no trailing slash. It is also the issuer of game tokens. */
  BETTER_AUTH_URL: z.url().refine((v) => !v.endsWith("/"), "no trailing slash"),
});
export type ServerEnv = z.infer<typeof serverSchema>;

let cached: ServerEnv | null = null;
/** Server code only. Throws, naming the variable, when one is missing or malformed. */
export function serverEnv(): ServerEnv {
  cached ??= serverSchema.parse(process.env);
  return cached;
}
