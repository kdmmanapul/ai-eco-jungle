"use client";

import { plainName } from "../net/feed-text";
import { ACTION_TEXT, ACTIVITY_TEXT, lookup } from "../words";
import { useAccount, useHud, useSpendState, useUi } from "./context";
import { Bar, BUTTON, BUTTON_ON, cx, GuestPrompt, Panel, SpendNotes } from "./ui";

// The creature being watched: what it is doing, its needs, age, kills, young and parents, and its sponsor. Read from
// `creature:inspect`, asked again twice a second while this is open. Sponsoring is here too: free, one creature at a time.

function Sponsor({ creatureId, sponsor, alive }: { creatureId: number; sponsor: string | null; alive: boolean }) {
  const { session } = useHud();
  const account = useAccount();
  const wallet = useUi("wallet");
  const pending = useUi("pending").find((p) => p.kind === "sponsor");
  const { canSpend, why } = useSpendState("sponsor");
  const mine = wallet?.sponsoredCreatureId === creatureId;
  // while the request is out, show what was asked for; on an error the pending entry goes and this shows what was there
  const shownMine = pending ? pending.creatureId === creatureId : mine;
  return (
    <div className="mt-2 border-t border-bone-100/15 pt-2">
      <p className="text-[12px]">
        <span className="opacity-70">Sponsor: </span>
        {sponsor ?? <span className="opacity-70">nobody yet</span>}
      </p>
      {account.status === "member" ? (
        alive && (
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            {shownMine ? (
              <>
                <span className={cx(BUTTON, BUTTON_ON, "cursor-default")}>
                  {pending ? "Sponsoring… (pending)" : "You sponsor it"}
                </span>
                <button
                  type="button"
                  className={BUTTON}
                  disabled={!canSpend}
                  onClick={() => void session.spender.sponsor(null)}
                >
                  End sponsorship
                </button>
              </>
            ) : (
              <button
                type="button"
                className={BUTTON}
                disabled={!canSpend}
                onClick={() => void session.spender.sponsor(creatureId)}
                title="Free. Your name shows on its panel; you hear how it gets on."
              >
                {pending ? "Sending… (pending)" : "Sponsor it (free)"}
              </button>
            )}
            {!shownMine && wallet?.sponsoredCreatureId != null && (
              <span className="text-[12px] opacity-70">This moves your sponsorship from your other creature.</span>
            )}
          </div>
        )
      ) : account.status === "guest" ? (
        <GuestPrompt />
      ) : null}
      <SpendNotes kind="sponsor" why={account.status === "member" ? why : null} />
    </div>
  );
}

export function WatchedPanel() {
  const { session } = useHud();
  const store = session.store;
  const watched = useUi("watched");
  const contenders = useUi("contenders");
  if (!watched) return null;
  const d = watched.detail;
  const contender = contenders.find((c) => c.creatureId === watched.id);
  const species = d?.speciesId ?? watched.speciesId;
  const name = contender?.name ?? d?.name ?? (species ? `A ${plainName(species)}` : `Creature ${watched.id}`);
  const activity = d ? lookup(ACTIVITY_TEXT, d.activity) : null;
  const action = d ? lookup(ACTION_TEXT, d.action) : null;
  const parent = (id: number | null | undefined, label: string) =>
    id == null ? null : (
      <button
        type="button"
        className="underline decoration-dotted hover:text-amber-400"
        onClick={() => store.view.follow(id)}
        title={`Watch its ${label}`}
      >
        {store.contenderName(id) ?? `${label} #${id}`}
      </button>
    );
  return (
    <Panel
      id="watched"
      title="Watching"
      sub={name}
      openOnWide
      onClose={() => store.view.stopWatching()}
      className="border-amber-400/40"
    >
      <div className="flex items-center gap-2">
        {species && <img alt="" src={`/assets/fauna/${species}.svg`} width={40} height={40} />}
        <div className="min-w-0">
          <p className="truncate text-[15px] font-semibold">
            {contender && (
              <span className="text-amber-400" title="Contender">
                ♛{" "}
              </span>
            )}
            {name}
          </p>
          <p className="text-[12px] opacity-80">
            {species ? plainName(species) : "creature"}
            {d ? ` · ${d.ageDays.toFixed(1)} days old` : ""}
          </p>
        </div>
      </div>
      {watched.gone ? (
        <p className="mt-2 text-[12px]">It is no longer in the jungle.</p>
      ) : !d ? (
        <p className="mt-2 text-[12px] opacity-70">Asking the jungle about it…</p>
      ) : (
        <>
          <p className="mt-1.5 text-[12px]">
            {activity}
            {action && action !== activity ? `, ${action}` : ""}
          </p>
          <div className="mt-1.5 grid grid-cols-2 gap-x-3">
            <Bar label="Health" value={d.health} tone="bg-leaf-400" />
            <Bar label="Energy" value={d.energy} tone="bg-water-300" />
            <Bar label="Hunger" value={d.hunger} tone="bg-amber-400" />
            <Bar label="Thirst" value={d.thirst} tone="bg-water-500" />
          </div>
          <p className="text-[12px] tabular-nums">
            Kills {d.kills} · Young {d.offspring}
          </p>
          <p className="mt-0.5 text-[12px]">
            <span className="opacity-70">Parents: </span>
            {d.motherId == null && d.fatherId == null ? (
              "the first generation"
            ) : (
              <>
                {parent(d.motherId, "mother")}
                {d.motherId != null && d.fatherId != null ? " and " : ""}
                {parent(d.fatherId, "father")}
              </>
            )}
          </p>
        </>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button type="button" className={BUTTON} onClick={() => store.view.follow(watched.id)}>
          Follow with the camera
        </button>
      </div>
      <Sponsor creatureId={watched.id} sponsor={d?.sponsor ?? null} alive={!watched.gone} />
    </Panel>
  );
}
