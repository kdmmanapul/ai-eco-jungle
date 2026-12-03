"use client";

import { useEffect, useMemo, useState } from "react";
import type { JungleSession } from "../session";
import { ITEM_TEXT, seeds } from "../words";
import { ActionBar } from "./action-bar";
import { ContendersPanel } from "./contenders-panel";
import { HudContext, useHud, useUi } from "./context";
import { DropPanel } from "./drop-panel";
import { FeedPanel } from "./feed-panel";
import { MapPanel } from "./map-panel";
import { PlacesPanel } from "./places-panel";
import { PredictPanel } from "./predict-panel";
import { TopExtras, TopPanel } from "./top-panel";
import { BUTTON, cx } from "./ui";
import { VotePanel } from "./vote-panel";
import { WalletPanel } from "./wallet-panel";
import { WatchedPanel } from "./watched-panel";

// The interface around the jungle. On a wide screen the panels sit in columns beside the picture; on a phone they are a
// wrapping row of chips with 16px gutters, and an opened one takes the full width. Every panel minimises; H hides them all.

function Banners() {
  const connection = useUi("connection");
  const season = useUi("season");
  const weather = useUi("weather");
  const lines: { key: string; text: string; tone: "warn" | "bad" | "flood" }[] = [];
  if (connection.phase === "reconnecting")
    lines.push({
      key: "re",
      text:
        connection.reason === "RATE_LIMITED"
          ? "Too many connections from here. Trying again shortly…"
          : connection.reason === "UNAUTHENTICATED"
            ? "Signing you in to the jungle again…"
            : "Reconnecting to the jungle…",
      tone: "warn",
    });
  if (connection.phase === "refused")
    lines.push({
      key: "no",
      text:
        connection.reason === "PROTOCOL_MISMATCH"
          ? "A new version of EcoFight is out. Reloading…"
          : "This page is not allowed to connect to the jungle.",
      tone: "bad",
    });
  if (season?.simStatus === "standby")
    lines.push({ key: "sb", text: "The jungle is changing hands. Seeds are paused for a moment.", tone: "warn" });
  if (season?.simStatus === "paused")
    lines.push({
      key: "pa",
      text: "The jungle is paused while it catches up. Seeds cannot be used right now.",
      tone: "warn",
    });
  if (weather?.flood === "finale")
    lines.push({ key: "fl", text: "The Flood is rising. The last Contender standing wins.", tone: "flood" });
  else if (weather?.flood === "surge") lines.push({ key: "su", text: "The river has burst its banks.", tone: "flood" });
  if (season?.phase === "ended") lines.push({ key: "en", text: "The season is over.", tone: "flood" });
  return (
    <div role="status" aria-live="polite" className="flex flex-col items-center gap-1.5">
      {lines.map((l) => (
        <p
          key={l.key}
          className={cx(
            "pointer-events-auto rounded-lg px-3 py-1.5 text-center font-semibold shadow-lg",
            l.tone === "bad"
              ? "bg-ember-500 text-bone-100"
              : l.tone === "flood"
                ? "bg-water-700/95"
                : "bg-amber-400 text-ink-900",
          )}
        >
          {l.text}
        </p>
      ))}
    </div>
  );
}

/** Old Kapok's newest headline, large over the jungle for a few seconds. */
function Headline() {
  const headline = useUi("headline");
  const [shown, setShown] = useState<number | null>(null);
  useEffect(() => {
    if (!headline) return;
    setShown(headline.serial);
    const t = setTimeout(() => setShown(null), 7000);
    return () => clearTimeout(t);
  }, [headline]);
  return (
    <p
      aria-hidden="true"
      className={cx(
        "mx-auto w-[min(90vw,640px)] text-center text-[22px] font-bold text-amber-400 transition-opacity duration-700 [text-shadow:0_2px_8px_#000,0_0_2px_#000]",
        headline && shown === headline.serial ? "opacity-100" : "opacity-0",
      )}
    >
      {headline?.text}
    </p>
  );
}

function PlacingHint() {
  const placing = useUi("placing");
  if (!placing) return null;
  return (
    <p className="mx-auto w-fit max-w-[90vw] rounded-lg bg-ink-900/90 px-3 py-1.5 text-center text-amber-400">
      Click the jungle where the {ITEM_TEXT[placing.itemId].name.toLowerCase()} should land ({seeds(placing.price)}{" "}
      Seeds) · Esc cancels
    </p>
  );
}

function Layout() {
  const { session } = useHud();
  const hidden = useUi("panelsHidden");
  if (hidden)
    return (
      <button
        type="button"
        className={cx(BUTTON, "pointer-events-auto absolute top-2.5 left-2.5 opacity-60 hover:opacity-100")}
        onClick={() => session.store.ui.set("panelsHidden", false)}
      >
        Show panels (H)
      </button>
    );
  return (
    <>
      {/* under the panels, so it never covers one */}
      <div className="absolute inset-x-0 top-[22%] px-4 max-md:top-auto max-md:bottom-28">
        <Headline />
      </div>
      <div className="absolute inset-0 grid grid-cols-[minmax(0,auto)_1fr_minmax(0,auto)] grid-rows-[auto_minmax(0,1fr)_auto] gap-2 p-2.5 pb-16 max-md:flex max-md:flex-wrap max-md:content-start max-md:items-start max-md:gap-1.5 max-md:overflow-x-hidden max-md:overflow-y-auto max-md:px-4 max-md:pt-2 max-md:pb-20">
        <div className="col-span-3 row-start-1 flex min-w-0 items-start justify-between gap-2 max-md:contents">
          <TopPanel />
          <TopExtras />
        </div>
        <div className="col-start-1 row-start-2 flex min-h-0 flex-col items-start gap-2 overflow-y-auto max-md:contents">
          <ContendersPanel />
          <PredictPanel />
          <VotePanel />
          <PlacesPanel />
        </div>
        <div className="col-start-3 row-start-2 flex min-h-0 flex-col items-end gap-2 overflow-y-auto max-md:contents">
          <WatchedPanel />
          <FeedPanel />
          <WalletPanel />
        </div>
        <div className="col-span-2 col-start-1 row-start-3 flex flex-col items-start justify-end gap-2 max-md:contents">
          <DropPanel />
        </div>
        <div className="col-start-3 row-start-3 self-end justify-self-end max-md:contents">
          <MapPanel />
        </div>
      </div>
      <div className="absolute inset-x-0 top-[calc(env(safe-area-inset-top)+64px)] flex flex-col items-center gap-2 px-4 max-md:top-auto max-md:bottom-20">
        <Banners />
        <PlacingHint />
      </div>
      <div className="absolute inset-x-2 bottom-2 flex justify-center">
        <ActionBar />
      </div>
    </>
  );
}

export function Hud({ session, guestOnly }: { session: JungleSession; guestOnly: boolean }) {
  const api = useMemo(() => ({ session, guestOnly }), [session, guestOnly]);
  return (
    <HudContext.Provider value={api}>
      <div className="pointer-events-none fixed inset-0 overflow-hidden text-[13px] leading-snug">
        <Layout />
      </div>
    </HudContext.Provider>
  );
}
