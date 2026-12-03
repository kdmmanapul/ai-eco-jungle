"use client";

import { type DirectorEventId, dayAtTick, hourAtTick, VOTE } from "@ecofight/shared";
import { useState } from "react";
import { clockText, EVENT_TEXT, seeds } from "../words";
import { useAccount, useHud, useSpendState, useUi } from "./context";
import { BUTTON, BUTTON_ON, cx, GuestPrompt, Panel, SpendNotes } from "./ui";

// The daily vote (`vote:open`): Old Kapok offers three events; each account has one ballot, which Seeds can boost by
// whole extra votes. The tallies update as ballots arrive; the last message names the winner.

const VOTED_KEY = "ecofight-voted";

function votedIn(): string[] {
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(VOTED_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function rememberVote(voteId: string): void {
  try {
    sessionStorage.setItem(VOTED_KEY, JSON.stringify([...votedIn(), voteId].slice(-10)));
  } catch {
    // a private window: the ballot is still counted, just not remembered here
  }
}

export function VotePanel() {
  const { session } = useHud();
  const account = useAccount();
  const vote = useUi("vote");
  const wallet = useUi("wallet");
  const pendingAll = useUi("pending");
  const { canSpend, why } = useSpendState("vote");
  const [choice, setChoice] = useState<DirectorEventId | null>(null);
  const [boost, setBoost] = useState(0);
  const [voted, setVoted] = useState<string[]>(votedIn);
  const member = account.status === "member";

  if (!vote) {
    return (
      <Panel id="vote" title="Daily vote">
        <p className="text-[12px] opacity-70">The next vote opens at dawn.</p>
      </Panel>
    );
  }
  const total = vote.options.reduce((s, o) => s + o.tally, 0);
  const pending = pendingAll.find((p) => p.kind === "vote" && p.voteId === vote.voteId);
  const done = voted.includes(vote.voteId);
  const open = vote.status === "open";
  const picked = pending?.eventId ?? choice;
  const maxBoost = Math.min(
    VOTE.boostMaxSeeds,
    Math.floor((wallet?.balance ?? 0) / VOTE.boostSeedsPerVote) * VOTE.boostSeedsPerVote,
  );
  const h = hourAtTick(vote.closesAtTick);
  /** What the ballot will add: the slider, capped by what the spectator can afford. */
  const shownBoost = Math.min(boost, maxBoost);

  return (
    <Panel id="vote" title="Daily vote" sub={open ? `Day ${vote.inGameDay}` : "closed"}>
      <p className="text-[12px] opacity-75">
        {open
          ? `What should Old Kapok send next? Closes ${clockText(dayAtTick(vote.closesAtTick), Math.floor(h), Math.floor((h - Math.floor(h)) * 60))}.`
          : vote.winnerEventId
            ? `The jungle chose: ${EVENT_TEXT[vote.winnerEventId].name}.`
            : "The vote has closed."}
      </p>
      <ul className="mt-1.5 flex flex-col gap-1">
        {vote.options.map((o) => {
          const share = total > 0 ? Math.round((o.tally / total) * 100) : 0;
          const selectable = member && open && !done && !pending;
          return (
            <li key={o.eventId}>
              <button
                type="button"
                disabled={!selectable}
                aria-pressed={picked === o.eventId}
                onClick={() => setChoice(o.eventId)}
                title={EVENT_TEXT[o.eventId].does}
                className={cx(
                  "w-full rounded-[5px] border px-1.5 py-1 text-left disabled:cursor-default",
                  vote.winnerEventId === o.eventId
                    ? "border-leaf-400"
                    : picked === o.eventId
                      ? "border-amber-400 bg-amber-400/15"
                      : "border-transparent",
                  selectable && "hover:bg-bone-100/10",
                )}
              >
                <span className="flex items-center gap-2">
                  <span className="flex-1">{EVENT_TEXT[o.eventId].name}</span>
                  <span className="tabular-nums opacity-85">
                    {o.tally} {o.tally === 1 ? "vote" : "votes"}
                  </span>
                </span>
                <span className="block text-[12px] opacity-70">{EVENT_TEXT[o.eventId].does}</span>
                <span className="mt-0.5 block h-1 overflow-hidden rounded bg-bone-100/15">
                  <i className="block h-full bg-leaf-400" style={{ width: `${share}%` }} />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {open && member && !done && (
        <div className="mt-2">
          <label className="flex items-center gap-2 text-[12px]" htmlFor="vote-boost">
            <span className="opacity-80">Boost</span>
            <input
              id="vote-boost"
              type="range"
              min={0}
              max={maxBoost}
              step={VOTE.boostSeedsPerVote}
              value={Math.min(boost, maxBoost)}
              disabled={maxBoost === 0 || Boolean(pending)}
              onChange={(e) => setBoost(Number(e.target.value))}
              className="flex-1 accent-amber-400"
            />
            <span className="w-28 text-right tabular-nums">
              {shownBoost > 0
                ? `+${shownBoost / VOTE.boostSeedsPerVote} votes, ${seeds(shownBoost)} Seeds`
                : "free vote"}
            </span>
          </label>
          <button
            type="button"
            className={cx(BUTTON, "mt-1.5 w-full", picked && canSpend && BUTTON_ON)}
            disabled={!picked || !canSpend}
            onClick={() => {
              if (!picked) return;
              const seedsToSpend = shownBoost;
              void session.spender.vote(vote.voteId, picked, seedsToSpend).then((ok) => {
                if (ok) {
                  rememberVote(vote.voteId);
                  setVoted(votedIn());
                }
              });
            }}
          >
            {pending
              ? "Casting… (pending)"
              : picked
                ? `Vote for ${EVENT_TEXT[picked].name}${shownBoost > 0 ? ` (+${seeds(shownBoost)} Seeds)` : ""}`
                : "Pick an event"}
          </button>
        </div>
      )}
      {open && member && done && <p className="mt-2 text-[12px] text-leaf-300">Your ballot is in.</p>}
      {account.status === "guest" && open && <GuestPrompt />}
      <SpendNotes kind="vote" why={member && open ? why : null} />
    </Panel>
  );
}
