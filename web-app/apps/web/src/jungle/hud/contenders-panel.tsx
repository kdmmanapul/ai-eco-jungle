"use client";

import { causeText, plainName } from "../net/feed-text";
import { useHud, useUi } from "./context";
import { cx, Panel } from "./ui";

// The twelve Contenders: who is still standing, their legacy points, and how the fallen fell. Click one to watch it.

export function ContendersPanel() {
  const { session } = useHud();
  const contenders = useUi("contenders");
  const watched = useUi("watched");
  const alive = contenders.filter((c) => c.alive).length;
  const sorted = [...contenders].sort(
    (a, b) => Number(b.alive) - Number(a.alive) || b.legacyPoints - a.legacyPoints || a.index - b.index,
  );
  return (
    <Panel id="contenders" title="Contenders" sub={contenders.length ? `${alive} of ${contenders.length} alive` : ""}>
      {contenders.length === 0 && <p className="text-[12px] opacity-70">Waiting for the season…</p>}
      <ul className="flex flex-col gap-0.5">
        {sorted.map((c) => (
          <li key={c.index}>
            <button
              type="button"
              disabled={!c.alive}
              onClick={() => session.store.view.follow(c.creatureId)}
              className={cx(
                "flex w-full items-center gap-1.5 rounded-[5px] px-1 py-0.5 text-left hover:bg-bone-100/10 disabled:hover:bg-transparent",
                watched?.id === c.creatureId && "bg-bone-100/15",
              )}
              title={c.alive ? `Watch ${c.name}` : undefined}
            >
              <img alt="" src={`/assets/fauna/${c.speciesId}.svg`} width={20} height={20} className="shrink-0" />
              <span className={cx("min-w-0 flex-1 truncate", !c.alive && "line-through opacity-50")}>
                {c.name} <span className="opacity-60">· {plainName(c.speciesId)}</span>
                {!c.alive && c.cause && <span className="sr-only">, fallen: {causeText(c.cause)}</span>}
              </span>
              <span className="shrink-0 tabular-nums opacity-85" title="Legacy points">
                {c.legacyPoints}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-[12px] opacity-70">Last one alive wins the season. Pick a name to watch it.</p>
    </Panel>
  );
}
