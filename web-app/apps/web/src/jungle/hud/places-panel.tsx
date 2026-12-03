"use client";

import { useHud, useUi } from "./context";
import { BUTTON, Panel } from "./ui";

// Places: the season's landmarks, one click away. Ported from the Places panel of assets/world-demo.html.

export function PlacesPanel() {
  const { session } = useHud();
  const world = useUi("world");
  const landmarks = world?.landmarks ?? [];
  return (
    <Panel
      id="places"
      title="Places"
      sub={landmarks.length ? `${landmarks.length} ${landmarks.length === 1 ? "landmark" : "landmarks"}` : undefined}
    >
      <div className="flex flex-wrap gap-1.5">
        {landmarks.map((m) => (
          <button
            key={`${m.type}-${m.x}-${m.y}`}
            type="button"
            className={BUTTON}
            onClick={() => session.store.view.lookAt(m.x, m.y)}
          >
            {m.name}
          </button>
        ))}
      </div>
    </Panel>
  );
}
