import { schema } from "@ecofight/db";
import { GAME_TOKEN_AUDIENCE } from "@ecofight/shared";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { anonymous, jwt } from "better-auth/plugins";
import { serverEnv } from "../env";
import { database } from "./db";

// Sign-in for the site (documentation/architecture/overview.md, walkthrough a). Guests get an anonymous session so they
// can watch; an account is needed to hold Seeds. The game server never sees a session: the browser asks this app for a
// short-lived game token (a JWT signed by the jwt plugin) and the game server checks it against the public keys at
// /api/auth/jwks.
// Built on the first request rather than at import, so `next build` needs no secrets or database.
function createAuth() {
  const env = serverEnv();
  return betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(database(), { provider: "pg", schema }),
    emailAndPassword: { enabled: true, minPasswordLength: 8 },
    plugins: [
      anonymous(),
      jwt({
        jwt: {
          issuer: env.BETTER_AUTH_URL,
          audience: GAME_TOKEN_AUDIENCE,
          // only used to open the socket; every reconnect asks for a fresh one
          expirationTime: "5m",
          definePayload: ({ user }) => ({ anon: user.isAnonymous === true, name: user.name }),
        },
      }),
      nextCookies(), // sets the session cookie from server actions; has to come last
    ],
  });
}

let instance: ReturnType<typeof createAuth> | null = null;
export function getAuth(): ReturnType<typeof createAuth> {
  instance ??= createAuth();
  return instance;
}
