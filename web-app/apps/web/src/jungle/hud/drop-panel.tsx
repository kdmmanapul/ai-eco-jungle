"use client";

import { DROPS, ITEM_IDS, ITEMS, type ItemId, TIME } from "@ecofight/shared";
import { useEffect, useState } from "react";
import { ITEM_TEXT, seeds } from "../words";
import { useAccount, useHud, useSpendState, useUi } from "./context";
import { BUTTON, BUTTON_ON, cx, GuestPrompt, Panel, SeedIcon, SpendNotes, useNow } from "./ui";

// Drop an item: the nine items with their live prices (`season:state.dropPrices`); pick one, then click the jungle where
// it should land. The request carries the price that was on screen as `maxPrice`, so it can never cost more than that.

const COOLDOWN_MS = (DROPS.perSpectatorCooldownTicks / TIME.ticksPerSecond) * 1000;

/** The price to show and to send as `maxPrice`: the live one from `season:state`, or the base price until it arrives. */
function priceOf(id: ItemId, live: readonly number[] | undefined): number {
  const now = live?.[ITEM_IDS.indexOf(id)];
  return now !== undefined && now > 0 ? now : ITEMS[id].price;
}

export function DropPanel() {
  const { session } = useHud();
  const store = session.store;
  const account = useAccount();
  const season = useUi("season");
  const wallet = useUi("wallet");
  const placing = useUi("placing");
  const { canSpend, why, pending } = useSpendState("drop");
  const [lastDrop, setLastDrop] = useState(0);
  const now = useNow();
  const member = account.status === "member";
  const wait = Math.max(0, Math.ceil((lastDrop + COOLDOWN_MS - now) / 1000));

  const cancel = () => {
    store.ui.set("placing", null);
    store.placeListener = null;
  };

  useEffect(() => {
    if (!placing) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        store.ui.set("placing", null);
        store.placeListener = null;
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [placing, store]);

  // spending stops (a guest, a lost connection, standby): stop placing too
  useEffect(() => {
    if (!canSpend && !pending && store.ui.get("placing")) {
      store.ui.set("placing", null);
      store.placeListener = null;
    }
  }, [canSpend, pending, store]);

  const choose = (id: ItemId) => {
    if (placing?.itemId === id) {
      cancel();
      return;
    }
    // the price on screen when the item was picked is the most it may cost: if it has gone up by the time the request
    // arrives, the server refuses it and nothing is charged
    const price = priceOf(id, store.ui.get("season")?.dropPrices);
    store.ui.set("placing", { itemId: id, price });
    store.placeListener = (x, y) => {
      cancel();
      void session.spender.drop(id, x, y, price).then((ok) => {
        if (ok) setLastDrop(Date.now());
      });
    };
  };

  return (
    <Panel id="drops" title="Drop an item" sub={placing ? "pick a spot" : undefined} width="md:w-[330px]">
      <ul className="grid grid-cols-3 gap-1.5">
        {ITEM_IDS.map((id) => {
          const price = priceOf(id, season?.dropPrices);
          const affordable = (wallet?.balance ?? 0) >= price;
          const usable = member && canSpend && affordable && wait === 0;
          return (
            <li key={id}>
              <button
                type="button"
                disabled={!usable && placing?.itemId !== id}
                aria-pressed={placing?.itemId === id}
                title={`${ITEM_TEXT[id].name}: ${ITEM_TEXT[id].does}`}
                onClick={() => choose(id)}
                className={cx(
                  BUTTON,
                  "h-full w-full flex-col gap-0.5 px-1 py-1 text-[12px] leading-tight",
                  placing?.itemId === id && BUTTON_ON,
                )}
              >
                <img alt="" src={`/assets/items/${id}.svg`} width={28} height={28} />
                <span className="text-center">{ITEM_TEXT[id].name}</span>
                <span className="inline-flex items-center gap-0.5 font-semibold tabular-nums">
                  <SeedIcon size={12} />
                  {seeds(price)}
                  <span className="sr-only">Seeds</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {placing ? (
        <p className="mt-2 text-[12px] text-amber-400" role="status">
          Click the jungle where the {ITEM_TEXT[placing.itemId].name.toLowerCase()} should land, for{" "}
          {seeds(placing.price)} Seeds
          {placing.itemId === "rain-totem" ? " (it rains on that whole region)" : ""}. Esc cancels.{" "}
          <button type="button" className="underline" onClick={cancel}>
            Cancel
          </button>
        </p>
      ) : member ? (
        <p className="mt-2 text-[12px] opacity-70">
          {pending
            ? "Sending your drop… (pending)"
            : wait > 0
              ? `Your next drop in ${wait} s.`
              : "Pick an item, then click the jungle. It falls for 10 to 30 seconds; any creature nearby can claim it."}
        </p>
      ) : null}
      {account.status === "guest" && <GuestPrompt />}
      <SpendNotes kind="drop" why={member ? why : null} />
    </Panel>
  );
}
