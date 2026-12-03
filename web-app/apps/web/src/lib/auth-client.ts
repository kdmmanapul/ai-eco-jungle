"use client";

import { anonymousClient, jwtClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient({ plugins: [anonymousClient(), jwtClient()] });

/**
 * A fresh game token for the socket handshake. A visitor with no session becomes a guest first, so anyone can watch
 * without signing up. Called on every connection attempt, because the token only lives five minutes.
 */
export async function gameToken(): Promise<string> {
  const session = await authClient.getSession();
  if (!session.data) {
    const guest = await authClient.signIn.anonymous();
    if (guest.error) throw new Error(`Could not start a guest session: ${guest.error.message ?? guest.error.status}`);
  }
  const reply = await authClient.token();
  if (reply.error || !reply.data) throw new Error(`Could not get a game token: ${reply.error?.message ?? "no token"}`);
  return reply.data.token;
}
