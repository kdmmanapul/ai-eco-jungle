"use client";

import Link from "next/link";
import { authClient } from "../../lib/auth-client";
import { clockText, regionName, seeds, WEATHER_ICON, WEATHER_TEXT } from "../words";
import { useAccount, useHud, useUi } from "./context";
import { BUTTON, BUTTON_ON, cx, Panel, SeedIcon } from "./ui";

// The bar along the top: the in-game day and hour, the weather where the camera is, how many are watching, the state of
// the connection, Seeds, sound and the account. Opened, it adds the camera buttons and the help line.

function ConnectionDot() {
  const connection = useUi("connection");
  const tone =
    connection.phase === "live" ? "bg-leaf-400" : connection.phase === "refused" ? "bg-ember-500" : "bg-amber-400";
  const text =
    connection.phase === "live"
      ? "Live"
      : connection.phase === "connecting"
        ? "Connecting"
        : connection.phase === "reconnecting"
          ? "Reconnecting"
          : "Not connected";
  return (
    <span className="inline-flex items-center gap-1 font-normal text-bone-100/90" title={text}>
      <i className={cx("inline-block h-2 w-2 rounded-full", tone)} aria-hidden="true" />
      <span className="max-sm:sr-only">{text}</span>
    </span>
  );
}

function SoundButton() {
  const { session } = useHud();
  const sound = useUi("sound");
  return (
    <button
      type="button"
      className={cx(BUTTON, "px-2 py-0 leading-[20px]", sound === "on" && BUTTON_ON)}
      disabled={sound === "unavailable"}
      aria-pressed={sound === "on"}
      title={sound === "unavailable" ? "This browser cannot play sound" : sound === "on" ? "Sound: on" : "Sound: off"}
      onClick={() => session.setSound(sound !== "on")}
    >
      <span aria-hidden="true">{sound === "on" ? "🔊" : "🔈"}</span>
      <span className="sr-only">{sound === "on" ? "Turn sound off" : "Turn sound on"}</span>
    </button>
  );
}

function AccountButton() {
  const account = useAccount();
  const wallet = useUi("wallet");
  if (account.status === "loading") return <span className="font-normal opacity-60">…</span>;
  if (account.status === "guest")
    return (
      <Link href="/sign-in" className={cx(BUTTON, "px-2 py-0 leading-[20px] font-semibold")}>
        Sign in
      </Link>
    );
  return (
    <span className="inline-flex items-center gap-1.5 font-normal text-bone-100">
      <span className="inline-flex items-center gap-1 font-semibold tabular-nums" title="Your Seeds">
        <SeedIcon />
        {wallet ? seeds(wallet.balance) : "…"}
        <span className="sr-only">Seeds</span>
      </span>
      <button
        type="button"
        className={cx(BUTTON, "px-2 py-0 leading-[20px]")}
        title={`Signed in as ${account.name}. Sign out`}
        onClick={() => {
          void authClient.signOut().finally(() => window.location.reload());
        }}
      >
        Sign out
      </button>
    </span>
  );
}

export function TopPanel() {
  const { session } = useHud();
  const store = session.store;
  const clock = useUi("clock");
  const weather = useUi("weather");
  const season = useUi("season");
  const directorCam = useUi("directorCam");
  const directorNote = useUi("directorNote");
  const perf = useUi("perf");
  const sub = (
    <span className="inline-flex items-center gap-2.5">
      {clock && <span title={clock.night ? "Night" : "Day"}>{clockText(clock.day, clock.hour, clock.minute)}</span>}
      {weather && (
        <span title={`${WEATHER_TEXT[weather.weather]} over ${regionName(weather.regionId)}`}>
          <span aria-hidden="true">
            {weather.weather === "clear" && clock?.night ? "☾" : WEATHER_ICON[weather.weather]}{" "}
          </span>
          <span className="max-sm:hidden">{WEATHER_TEXT[weather.weather]}</span>
          <span className="sr-only sm:hidden">{WEATHER_TEXT[weather.weather]}</span>
        </span>
      )}
      {season && <span className="max-sm:hidden">{season.watching.toLocaleString("en-US")} watching</span>}
      <ConnectionDot />
    </span>
  );
  return (
    <Panel id="top" title="EcoFight" sub={sub} width="md:w-auto md:max-w-[min(100%,720px)]">
      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <span className="inline-flex gap-1">
          <button type="button" className={BUTTON} onClick={() => store.view.zoom(1 / 1.5)} title="Zoom in">
            ＋<span className="sr-only">Zoom in</span>
          </button>
          <button type="button" className={BUTTON} onClick={() => store.view.zoom(1.5)} title="Zoom out">
            －<span className="sr-only">Zoom out</span>
          </button>
          <button type="button" className={BUTTON} onClick={() => store.view.wholeMap()}>
            Whole map
          </button>
        </span>
        <button
          type="button"
          className={cx(BUTTON, directorCam && BUTTON_ON)}
          aria-pressed={directorCam}
          title="The camera follows the most dramatic thing happening"
          onClick={() => store.view.setDirectorCam(!directorCam)}
        >
          Director cam
        </button>
        <button
          type="button"
          className={BUTTON}
          title="Hide every panel (H)"
          onClick={() => store.ui.set("panelsHidden", true)}
        >
          Hide panels (H)
        </button>
      </div>
      {directorCam && directorNote && <p className="mt-1.5 text-[12px] opacity-75">Director cam: {directorNote}</p>}
      <p className="mt-1.5 text-[12px] opacity-70">
        {season ? `${season.watching.toLocaleString("en-US")} watching · ` : ""}
        Season {season?.number ?? "…"} · {perf.fps} fps
        {perf.detail < 2 ? ` · detail ${perf.detail === 1 ? "medium" : "low"}` : ""}
      </p>
      <p className="mt-1 text-[12px] opacity-70 max-md:hidden">
        Space: go to the action · drag to pan · right-drag or Shift-drag to turn and tilt · wheel to zoom · click an
        animal to follow it · H hides every panel
      </p>
      <p className="mt-1 text-[12px] opacity-70 md:hidden">
        Drag to pan · two fingers to turn and zoom · tap an animal to follow it
      </p>
    </Panel>
  );
}

/** Seeds and the account, outside the top panel, so they stay in reach when it is minimised. */
export function TopExtras() {
  return (
    <span className="pointer-events-auto inline-flex items-center gap-1.5 rounded-[10px] border border-bone-100/20 bg-canopy-900/90 px-2 py-1 backdrop-blur-md">
      <SoundButton />
      <AccountButton />
    </span>
  );
}
