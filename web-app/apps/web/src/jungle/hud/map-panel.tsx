"use client";

import { type PointerEvent, useEffect, useRef } from "react";
import { useHud } from "./context";
import { Panel } from "./ui";

// The map: the whole jungle as the default camera sees it, with the Contenders, the landmarks and the camera marked.
// The scene paints it; a click or a drag on it moves the camera there.

function MapCanvas() {
  const { session } = useHud();
  const store = session.store;
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    store.minimapCanvas = canvas.current;
    return () => {
      store.minimapCanvas = null;
    };
  }, [store]);
  const jump = (e: PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    store.view.minimapJump((e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height);
  };
  return (
    <canvas
      ref={canvas}
      width={400}
      height={200}
      aria-label="Map of the jungle. Contenders are gold, landmarks pale, the camera a ring. Click to move the camera there."
      className="block aspect-[2/1] w-full cursor-crosshair touch-none rounded-md md:w-[200px]"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        jump(e);
      }}
      onPointerMove={(e) => {
        if (e.buttons) jump(e);
      }}
    />
  );
}

export function MapPanel() {
  return (
    <Panel id="map" title="Map" openOnWide width="md:w-auto">
      <MapCanvas />
    </Panel>
  );
}
