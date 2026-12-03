import { connect, type Db } from "@ecofight/db";
import { serverEnv } from "../env";

// One small pool for the whole web app, made on first use. Server code only: the web app reads game tables and never
// writes them (documentation/architecture/data-model.md section 2); Better Auth writes its own tables through it.
let handle: ReturnType<typeof connect> | null = null;

export function database(): Db {
  const env = serverEnv();
  handle ??= connect(env.DATABASE_URL, { max: 5, ...(env.DATABASE_CA_CERT ? { ca: env.DATABASE_CA_CERT } : {}) });
  return handle.db;
}
