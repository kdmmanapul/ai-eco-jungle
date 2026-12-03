"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { publicEnv } from "../env";
import { gameToken } from "../lib/auth-client";
import { Hud } from "./hud/hud";
import { guestToken, type TokenProvider } from "./net/connection";
import { useSlice } from "./net/slices";
import { loadManifest } from "./scene/assets";
import { buildJungleView, type JungleView } from "./scene/jungle-view";
import { ModelBank } from "./scene/model-bank";
import { createUniforms } from "./scene/shader";
import { createSound } from "./scene/sound";
import { buildNoiseTextures, disposePhotos, loadPhotos } from "./scene/textures";
import { type JungleSession, startSession } from "./session";

// The spectator view: the 3D jungle with its panels (documentation/claude/rules/frontend.md). The session (socket, store,
// spender) lives as long as the page; the scene is built when the season's ground has arrived and rebuilt when a new
// season replaces it. The canvases are made here rather than by React, because Three.js owns what is drawn on them.
//
// Address options: `?guest=1` watches as a guest without signing in (also what local work without the web app's
// database needs); the scene's own options are listed in scene/jungle-view.ts.

function LoadingCover({ session }: { session: JungleSession }) {
  const loading = useSlice(session.store.ui, "loading");
  if (!loading) return null;
  return (
    <div className="absolute inset-0 grid place-items-center bg-canopy-900 p-5 text-center text-[18px]" role="status">
      {loading}
    </div>
  );
}

export function JungleApp() {
  const host = useRef<HTMLDivElement>(null);
  const [session, setSession] = useState<JungleSession | null>(null);
  const [guestOnly, setGuestOnly] = useState(false);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const params = new URLSearchParams(window.location.search);
    const asGuest = params.has("guest");
    // every connection attempt asks for a fresh token; without the web app's sign-in (local work) it watches as a guest
    const token: TokenProvider = asGuest
      ? guestToken
      : async () => {
          try {
            return await gameToken();
          } catch (error) {
            console.warn("Could not sign in to the jungle; watching as a guest.", error);
            return guestToken();
          }
        };
    const s = startSession({ url: publicEnv.NEXT_PUBLIC_GAME_WS_URL, token });
    const store = s.store;

    const gl = document.createElement("canvas");
    gl.className = "absolute inset-0 block h-full w-full cursor-grab touch-none";
    gl.setAttribute("role", "img");
    gl.setAttribute(
      "aria-label",
      "The jungle, live. Drag to move, wheel or pinch to zoom, click an animal to follow it. The feed panel describes what happens.",
    );
    const overlay = document.createElement("canvas");
    overlay.className = "pointer-events-none absolute inset-0 block h-full w-full";
    el.append(gl, overlay);
    const offPlacing = store.ui.subscribe("placing", () => {
      gl.style.cursor = store.ui.get("placing") ? "crosshair" : "";
    });

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: gl, antialias: true });
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      // bright sun and deep shade in one picture, the way a camera would take it
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
    } catch (error) {
      console.error(error);
      store.ui.set("loading", "This browser cannot draw the 3D jungle. The feed and the panels still follow the show.");
    }
    const camera = new THREE.PerspectiveCamera(38, 1, 0.5, 2000);
    const uniforms = createUniforms(0);
    const noiseTextures = buildNoiseTextures(uniforms);

    let stopped = false;
    const bank = new ModelBank();
    // models and pictures are optional: each one that fails or is slow is drawn from code instead
    const assets = (async () => {
      const manifest = await loadManifest();
      if (!stopped) s.attachSound(createSound(manifest));
      const [photos] = await Promise.all([loadPhotos(manifest), bank.load(manifest?.models ?? {})]);
      return { photos };
    })();

    let view: JungleView | null = null;
    let building = 0;
    const rebuild = async () => {
      const world = store.ui.get("world");
      if (!world || !renderer) return;
      const mine = ++building;
      if (!view) store.ui.set("loading", "Growing the jungle…");
      const { photos } = await assets;
      if (stopped || mine !== building || !renderer) return;
      view?.dispose();
      view = null;
      try {
        view = buildJungleView({
          store,
          world,
          connection: s.connection,
          renderer,
          camera,
          uniforms,
          bank,
          photos,
          sound: s.sound ?? createSound(null),
          glCanvas: gl,
          overlayCanvas: overlay,
          params,
          onFirstFrame() {
            store.ui.set("loading", null);
            document.documentElement.dataset.jungle = "ready";
          },
        });
      } catch (error) {
        console.error(error);
        store.ui.set("loading", "The jungle could not be drawn on this device. The feed and the panels still work.");
      }
    };
    const offWorld = store.ui.subscribe("world", () => void rebuild());
    void rebuild();
    setGuestOnly(asGuest);
    setSession(s);

    return () => {
      stopped = true;
      offWorld();
      offPlacing();
      view?.dispose();
      view = null;
      void assets.then(({ photos }) => disposePhotos(photos));
      bank.dispose();
      for (const t of noiseTextures) t.dispose();
      renderer?.dispose();
      s.dispose();
      gl.remove();
      overlay.remove();
      delete document.documentElement.dataset.jungle;
      setSession(null);
    };
  }, []);

  return (
    <div className="fixed inset-0 overflow-hidden bg-canopy-900">
      <div ref={host} className="absolute inset-0" />
      {session && <LoadingCover session={session} />}
      {session && <Hud session={session} guestOnly={guestOnly} />}
    </div>
  );
}
