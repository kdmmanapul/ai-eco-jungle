"use client";

import { hourAtTick } from "@ecofight/shared";
import { useEffect, useRef } from "react";
import type { FeedLine } from "../net/feed-text";
import { useHud, useUi } from "./context";
import { cx, Panel } from "./ui";

// The feed: a sentence for everything worth knowing (built here from `feed:event`) and Old Kapok's own lines
// (`narration:line`). It is the accessible version of the show: everything the canvas shows that matters is here too.

const TONE: Record<FeedLine["tone"], string> = {
  plain: "border-bone-100/30",
  big: "border-amber-400",
  bad: "border-ember-500",
  good: "border-glow-400",
  kapok: "border-leaf-300 italic",
};

function time(tick: number): string {
  const h = hourAtTick(tick);
  const hour = Math.floor(h);
  return `${String(hour).padStart(2, "0")}:${String(Math.floor((h - hour) * 60)).padStart(2, "0")}`;
}

export function FeedPanel() {
  const { session } = useHud();
  const feed = useUi("feed");
  const box = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);

  // keep the newest line in sight, unless the reader has scrolled up to read something older
  useEffect(() => {
    const el = box.current;
    if (el && stuck.current && feed.length > 0) el.scrollTop = el.scrollHeight;
  }, [feed]);

  const go = (line: FeedLine) => {
    if (line.creatureId !== null && session.store.locate(line.creatureId)) session.store.view.follow(line.creatureId);
    else if (line.x !== null && line.y !== null) session.store.view.lookAt(line.x, line.y);
  };

  return (
    <Panel id="feed" title="Old Kapok" sub="live feed" openOnWide>
      <div
        ref={box}
        role="log"
        aria-live="polite"
        aria-label="What is happening in the jungle"
        onScroll={(e) => {
          const el = e.currentTarget;
          stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
        className="flex max-h-[210px] flex-col gap-1.5 overflow-y-auto"
      >
        {feed.length === 0 && <p className="text-[12px] opacity-70">Quiet so far. The feed fills as things happen.</p>}
        {feed.map((line) => {
          const placed = line.creatureId !== null || line.x !== null;
          const body = (
            <>
              <small className="mr-1.5 tabular-nums opacity-60">{time(line.tick)}</small>
              {line.tone === "kapok" && <span className="sr-only">Old Kapok says: </span>}
              {line.text}
            </>
          );
          return placed ? (
            <button
              key={line.id}
              type="button"
              onClick={() => go(line)}
              className={cx("border-l-[3px] pl-1.5 text-left hover:bg-bone-100/10", TONE[line.tone])}
              title="Go there"
            >
              {body}
            </button>
          ) : (
            <p key={line.id} className={cx("border-l-[3px] pl-1.5", TONE[line.tone])}>
              {body}
            </p>
          );
        })}
      </div>
    </Panel>
  );
}
