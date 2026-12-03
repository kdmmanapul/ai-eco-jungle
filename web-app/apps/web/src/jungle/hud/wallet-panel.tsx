"use client";

import type { LedgerReason } from "@ecofight/shared";
import { seeds } from "../words";
import { useAccount, useHud, useSpendState, useUi } from "./context";
import { BUTTON, BUTTON_ON, cx, GuestPrompt, Panel, SeedIcon, SpendNotes } from "./ui";

// The spectator's Seeds: the balance (only ever from `wallet:update`), what is waiting for an answer, the last change,
// and the daily claim with its streak.

const REASON_TEXT: Record<LedgerReason, string> = {
  "signup-bonus": "welcome Seeds",
  "daily-claim": "daily claim",
  "watch-drip": "for watching",
  drop: "a drop",
  "drop-refund": "a drop given back",
  stake: "a stake",
  "stake-award": "your share of a pool",
  "stake-refund": "a stake given back",
  "vote-boost": "a vote boost",
  sponsorship: "sponsoring",
  "admin-adjust": "an adjustment",
};

export function WalletPanel() {
  const { session } = useHud();
  const account = useAccount();
  const wallet = useUi("wallet");
  const pending = useUi("pending");
  const { canSpend, why } = useSpendState("claim");
  const owed = pending.reduce((sum, p) => sum + p.amount, 0);
  const claiming = pending.some((p) => p.kind === "claim");
  const daily = wallet?.daily;
  return (
    <Panel
      id="wallet"
      title="Seeds"
      sub={account.status === "member" && wallet ? seeds(wallet.balance) : undefined}
      openOnWide
    >
      {account.status !== "member" ? (
        account.status === "guest" ? (
          <>
            <p className="text-[12px] opacity-80">
              Seeds are free play currency: predict outcomes, drop help into the jungle, boost your vote.
            </p>
            <GuestPrompt />
          </>
        ) : (
          <p className="text-[12px] opacity-70">Checking your account…</p>
        )
      ) : !wallet ? (
        <p className="text-[12px] opacity-70">Fetching your Seeds…</p>
      ) : (
        <>
          <p className="flex items-center gap-1.5 text-[20px] font-semibold tabular-nums">
            <SeedIcon size={22} />
            {seeds(wallet.balance)}
            <span className="text-[13px] font-normal opacity-80">Seeds</span>
          </p>
          {owed !== 0 && (
            <p className="text-[12px] text-amber-400" role="status">
              {owed > 0 ? `−${seeds(owed)}` : `+${seeds(-owed)}`} pending
            </p>
          )}
          {wallet.entry && (
            <p className="text-[12px] opacity-75">
              Last: {wallet.entry.amount >= 0 ? "+" : "−"}
              {seeds(Math.abs(wallet.entry.amount))} for {REASON_TEXT[wallet.entry.reason]}
            </p>
          )}
          {daily && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button
                type="button"
                className={cx(BUTTON, daily.available && canSpend && BUTTON_ON)}
                disabled={!daily.available || !canSpend}
                onClick={() => void session.spender.claim(daily.amount)}
              >
                {claiming
                  ? "Claiming… (pending)"
                  : daily.available
                    ? `Claim ${seeds(daily.amount)} Seeds`
                    : "Claimed today"}
              </button>
              <span className="text-[12px] opacity-75">
                {daily.available ? `Day ${daily.streakDay} of your streak` : `Tomorrow: day ${daily.streakDay}`}
              </span>
            </div>
          )}
          {wallet.sponsoredCreatureId != null && (
            <p className="mt-2 text-[12px]">
              You sponsor{" "}
              <button
                type="button"
                className="underline decoration-dotted hover:text-amber-400"
                onClick={() => {
                  if (wallet.sponsoredCreatureId != null) session.store.view.follow(wallet.sponsoredCreatureId);
                }}
              >
                {session.store.contenderName(wallet.sponsoredCreatureId) ?? `creature #${wallet.sponsoredCreatureId}`}
              </button>
              .
            </p>
          )}
          <SpendNotes kind="claim" why={why} />
        </>
      )}
    </Panel>
  );
}
