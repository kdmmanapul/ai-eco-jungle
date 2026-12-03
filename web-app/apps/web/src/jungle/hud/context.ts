"use client";

import { createContext, useContext } from "react";
import { authClient } from "../../lib/auth-client";
import { useSlice } from "../net/slices";
import type { SpendKind, UiState } from "../net/world-store";
import type { JungleSession } from "../session";

// What every panel of the interface reaches: the session (store, spender, sound) and who the spectator is.

export interface HudApi {
  readonly session: JungleSession;
  /** The page was opened to watch as a guest (`?guest=1`): no sign-in is attempted. */
  readonly guestOnly: boolean;
}

export const HudContext = createContext<HudApi | null>(null);

export function useHud(): HudApi {
  const api = useContext(HudContext);
  if (!api) throw new Error("useHud is used outside the jungle's interface");
  return api;
}

/** Re-renders when this one value of the jungle's interface state is replaced. */
export function useUi<K extends keyof UiState>(key: K): UiState[K] {
  return useSlice(useHud().session.store.ui, key);
}

export type Account =
  | { readonly status: "loading" }
  | { readonly status: "guest" }
  | { readonly status: "member"; readonly name: string };

/**
 * Who is watching. A guest session (the anonymous sign-in) counts as a guest: it can watch but cannot hold Seeds.
 * The game server has the last word: it sends `wallet:update` only to a signed-in spectator, so a wallet means a member.
 */
export function useAccount(): Account {
  const { guestOnly } = useHud();
  const session = authClient.useSession();
  const wallet = useUi("wallet");
  const user = session.data?.user;
  const anonymous = !user || ("isAnonymous" in user && user.isAnonymous === true);
  if (wallet) return { status: "member", name: (!anonymous && user?.name) || "Spectator" };
  if (guestOnly) return { status: "guest" };
  if (session.isPending) return { status: "loading" };
  if (anonymous) return { status: "guest" };
  return { status: "member", name: user.name || "Spectator" };
}

/**
 * Whether a spend can be sent now, and if not, why. Spending is open to members while the jungle is live and the
 * socket is up (realtime-protocol.md section 5: standby and paused disable spend buttons).
 */
export function useSpendState(kind: SpendKind): { canSpend: boolean; why: string | null; pending: boolean } {
  const account = useAccount();
  const season = useUi("season");
  const connection = useUi("connection");
  const wallet = useUi("wallet");
  const pending = useUi("pending").some((p) => p.kind === kind);
  let why: string | null = null;
  if (account.status !== "member") why = "Create an account to use Seeds.";
  else if (connection.phase !== "live") why = "Waiting for the connection to the jungle.";
  // signed in, but the game server has not sent a wallet (yet): it may not know this spectator as a member
  else if (!wallet) why = "Fetching your Seeds…";
  else if (season?.simStatus === "standby") why = "The jungle is changing hands. Spending is paused for a moment.";
  else if (season?.simStatus === "paused") why = "The jungle is paused. Seeds cannot be used right now.";
  else if (season && season.phase === "ended") why = "The season has ended.";
  return { canSpend: why === null && !pending, why, pending };
}
