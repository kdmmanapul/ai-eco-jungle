"use client";

import { useHud, useUi } from "./context";
import { BUTTON, BUTTON_ON, cx } from "./ui";

// Go to the action: the liveliest things going on right now, best first (Space jumps to the first, again for the next;
// 1 to 3 pick one). The list is built only from what every spectator is sent, so everyone is offered the same places.

export function ActionBar() {
  const { session } = useHud();
  const store = session.store;
  const hot = useUi("hot");
  const directorCam = useUi("directorCam");
  const shown = hot.slice(0, 3);
  return (
    <nav
      aria-label="Go to the action"
      className="pointer-events-auto flex max-w-full items-center gap-1.5 rounded-xl border border-bone-100/20 bg-canopy-900/90 px-2 py-1.5 backdrop-blur-md"
    >
      <ul className="flex min-w-0 gap-1.5">
        {shown.length === 0 ? (
          <li>
            <button
              type="button"
              className={cx(BUTTON, BUTTON_ON, "font-semibold")}
              onClick={() => store.view.goToAction(-1)}
            >
              <kbd className="rounded border border-current px-1 text-[11px] opacity-75 max-md:hidden">Space</kbd>
              Quiet for now: visit a Contender
            </button>
          </li>
        ) : (
          shown.map((h, k) => (
            <li key={h.key} className={cx("min-w-0", k > 0 && "max-md:hidden")}>
              <button
                type="button"
                title={`Go there (key ${k + 1})`}
                onClick={() => store.view.goToAction(k)}
                className={cx(BUTTON, "max-w-[56vw] md:max-w-[340px]", k === 0 && cx(BUTTON_ON, "font-semibold"))}
              >
                <b className="tabular-nums">{k + 1}</b>
                {k === 0 && (
                  <kbd className="rounded border border-current px-1 text-[11px] font-normal opacity-75 max-md:hidden">
                    Space
                  </kbd>
                )}
                <span className="truncate">{h.text}</span>
              </button>
            </li>
          ))
        )}
      </ul>
      <button
        type="button"
        className={cx(BUTTON, "shrink-0", directorCam && BUTTON_ON)}
        aria-pressed={directorCam}
        title="Director cam: the camera follows the most dramatic thing happening"
        onClick={() => store.view.setDirectorCam(!directorCam)}
      >
        <span aria-hidden="true">🎬</span>
        <span className="max-sm:sr-only">Director</span>
      </button>
    </nav>
  );
}
