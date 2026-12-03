"use client";

import { dayAtTick, ECONOMY, hourAtTick, type MarketUpdate } from "@ecofight/shared";
import { useState } from "react";
import { clockText, marketQuestion, seeds } from "../words";
import { useAccount, useHud, useSpendState, useUi } from "./context";
import { BUTTON, BUTTON_ON, cx, GuestPrompt, Panel, SpendNotes } from "./ui";

// Predict: the open and locked markets from `market:update`, each option's pool, the spectator's own stakes (from
// `wallet:update.stakes`) and a stake of 10 to 1,000 Seeds per market. Pools are shared among the stakes on the outcome
// that happens, after a 5% cut.

const QUICK = [10, 50, 100, 500] as const;
const STATUS_ORDER: Record<MarketUpdate["status"], number> = { open: 0, locked: 1, settled: 2, void: 3 };

function when(tick: number): string {
  const h = hourAtTick(tick);
  const hour = Math.floor(h);
  return clockText(dayAtTick(tick), hour, Math.floor((h - hour) * 60));
}

function MarketCard({ m }: { m: MarketUpdate }) {
  const { session } = useHud();
  const account = useAccount();
  const contenders = useUi("contenders");
  const wallet = useUi("wallet");
  const pendingAll = useUi("pending");
  const { canSpend } = useSpendState("stake");
  const [choice, setChoice] = useState<string | null>(null);
  const [amount, setAmount] = useState<number>(50);

  const mine = (wallet?.stakes ?? []).filter((s) => s.marketId === m.marketId);
  const pending = pendingAll.filter((p) => p.kind === "stake" && p.marketId === m.marketId);
  const myTotal = mine.reduce((s, k) => s + k.amount, 0) + pending.reduce((s, p) => s + p.amount, 0);
  // one option per market: a spectator may add to a stake, not spread across options
  const held = mine[0]?.optionId ?? pending[0]?.optionId ?? null;
  const picked = held ?? choice;
  const room = ECONOMY.stakeMax - myTotal;
  const balance = wallet?.balance ?? 0;
  const valid = Number.isInteger(amount) && amount >= ECONOMY.stakeMin && amount <= room && amount <= balance;
  const option = m.options.find((o) => o.optionId === picked);
  const open = m.status === "open";
  const member = account.status === "member";

  return (
    <li className="rounded-md border border-bone-100/15 p-2">
      <p className="font-semibold">{marketQuestion(m, contenders)}</p>
      <p className="text-[12px] opacity-75">
        {m.status === "open"
          ? `Open · locks ${when(m.locksAtTick)}`
          : m.status === "locked"
            ? "Locked · waiting for the outcome"
            : m.status === "void"
              ? "Void · every stake was given back"
              : `Settled: ${m.options.find((o) => o.optionId === m.winningOptionId)?.label ?? "?"}`}
        {" · pool "}
        {seeds(m.poolSeeds)}
      </p>
      <ul className="mt-1.5 flex flex-col gap-1">
        {m.options.map((o) => {
          const share = m.poolSeeds > 0 ? Math.round((o.poolSeeds / m.poolSeeds) * 100) : 0;
          const myHere =
            mine.filter((s) => s.optionId === o.optionId).reduce((s, k) => s + k.amount, 0) +
            pending.filter((p) => p.optionId === o.optionId).reduce((s, p) => s + p.amount, 0);
          const waiting = pending.some((p) => p.optionId === o.optionId);
          const selectable = member && open && (held === null || held === o.optionId);
          const won = m.status === "settled" && m.winningOptionId === o.optionId;
          return (
            <li key={o.optionId}>
              <button
                type="button"
                disabled={!selectable}
                aria-pressed={picked === o.optionId}
                onClick={() => setChoice(o.optionId)}
                className={cx(
                  "w-full rounded-[5px] border px-1.5 py-1 text-left disabled:cursor-default",
                  won
                    ? "border-leaf-400"
                    : picked === o.optionId && open
                      ? "border-amber-400 bg-amber-400/15"
                      : "border-transparent",
                  selectable && "hover:bg-bone-100/10",
                )}
              >
                <span className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>
                  <span className="tabular-nums opacity-85">{seeds(o.poolSeeds)}</span>
                </span>
                <span className="mt-0.5 block h-1 overflow-hidden rounded bg-bone-100/15">
                  <i className="block h-full bg-amber-400" style={{ width: `${share}%` }} />
                </span>
                {myHere > 0 && (
                  <span className="mt-0.5 block text-[12px] text-amber-400">
                    Your stake: {seeds(myHere)}
                    {waiting ? " (pending)" : ""}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {mine.some((s) => s.status === "won" && s.awardedAmount !== null) && (
        <p className="mt-1 text-[12px] text-leaf-300">
          Your share: {seeds(mine.reduce((s, k) => s + (k.awardedAmount ?? 0), 0))} Seeds
        </p>
      )}
      {open && member && (
        <div className="mt-2">
          {room < ECONOMY.stakeMin ? (
            <p className="text-[12px] opacity-75">You have staked the most this market allows.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                <label className="text-[12px] opacity-80" htmlFor={`stake-${m.marketId}`}>
                  Stake
                </label>
                <input
                  id={`stake-${m.marketId}`}
                  type="number"
                  inputMode="numeric"
                  min={ECONOMY.stakeMin}
                  max={room}
                  step={1}
                  value={Number.isFinite(amount) ? amount : ""}
                  onChange={(e) => setAmount(Math.floor(Number(e.target.value)))}
                  className="w-20 rounded-[7px] border border-bone-100/25 bg-ink-900/60 px-2 py-1 tabular-nums"
                />
                {QUICK.filter((q) => q <= room).map((q) => (
                  <button
                    key={q}
                    type="button"
                    className={cx(BUTTON, "px-2 py-0.5", amount === q && BUTTON_ON)}
                    onClick={() => setAmount(q)}
                  >
                    {q}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={cx(BUTTON, "mt-1.5 w-full", valid && option && canSpend && BUTTON_ON)}
                disabled={!valid || !option || !canSpend}
                onClick={() => {
                  if (option && valid) void session.spender.stake(m.marketId, option.optionId, amount);
                }}
              >
                {option ? `Stake ${seeds(valid ? amount : 0)} Seeds on ${option.label}` : "Pick an outcome to stake on"}
              </button>
              <p className="mt-1 text-[12px] opacity-70">
                {amount > balance
                  ? "That is more Seeds than you have."
                  : amount > room
                    ? `You can add up to ${seeds(room)} more here.`
                    : `${ECONOMY.stakeMin} to ${seeds(ECONOMY.stakeMax)} per market. If it happens, the pool (less ${ECONOMY.predictionCutPercent}%) is shared among its stakes.`}
              </p>
            </>
          )}
        </div>
      )}
    </li>
  );
}

export function PredictPanel() {
  const account = useAccount();
  const markets = useUi("markets");
  const { why } = useSpendState("stake");
  const shown = [...markets]
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.locksAtTick - b.locksAtTick)
    // settled and void ones stay a while, so a spectator sees how their stake went; at most six markets in all
    .filter((m, i) => m.status === "open" || m.status === "locked" || i < 6);
  const open = markets.filter((m) => m.status === "open").length;
  return (
    <Panel id="predict" title="Predict" sub={open ? `${open} open` : undefined}>
      {shown.length === 0 && <p className="text-[12px] opacity-70">No predictions are open right now.</p>}
      <SpendNotes kind="stake" why={account.status === "member" ? why : null} />
      <ul className="flex flex-col gap-2">
        {shown.map((m) => (
          <MarketCard key={m.marketId} m={m} />
        ))}
      </ul>
      {account.status === "guest" && <GuestPrompt />}
    </Panel>
  );
}
