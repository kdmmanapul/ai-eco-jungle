import { GAME_TOKEN_AUDIENCE, gameTokenClaims } from "@ecofight/shared";
import { createRemoteJWKSet, jwtVerify } from "jose";

// Who a socket belongs to. Identity comes only from the game token checked when the socket connects
// (documentation/architecture/realtime-protocol.md, section 1); nothing in a message body is ever believed about it.

export interface Identity {
  readonly userId: string;
  /** Guests can watch. Anything that spends Seeds needs an account. */
  readonly isGuest: boolean;
  /** Display name: untrusted text chosen by the spectator. */
  readonly name: string | null;
}

/** Returns who the token belongs to, or null when it is missing, malformed, expired or not signed by the web app. */
export type TokenVerifier = (token: string) => Promise<Identity | null>;

/** Checks tokens against the web app's public keys. The keys are fetched once, cached, and fetched again when an unknown key id turns up. */
export function jwksVerifier(options: { jwksUrl: string; issuer: string }): TokenVerifier {
  const keys = createRemoteJWKSet(new URL(options.jwksUrl), { cooldownDuration: 30_000, cacheMaxAge: 10 * 60_000 });
  return async (token) => {
    try {
      const { payload } = await jwtVerify(token, keys, { issuer: options.issuer, audience: GAME_TOKEN_AUDIENCE });
      const claims = gameTokenClaims.safeParse(payload);
      if (!claims.success) return null;
      return { userId: claims.data.sub, isGuest: claims.data.anon, name: claims.data.name ?? null };
    } catch {
      return null; // expired, wrong audience, bad signature, or the keys could not be fetched: all mean "not let in"
    }
  };
}

/**
 * For local work with no web app running: every connection is a new guest, whatever token it sends.
 * Guests cannot spend, so nothing of value is reachable this way. Never used when `GAME_JWKS_URL` is set.
 */
export function guestVerifier(): TokenVerifier {
  let n = 0;
  return async () => ({ userId: `guest-${++n}`, isGuest: true, name: null });
}
