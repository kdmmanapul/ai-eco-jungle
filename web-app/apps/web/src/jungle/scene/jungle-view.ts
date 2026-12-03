import { hourAtTick, SPECIES_IDS, TIME } from "@ecofight/shared";
import * as THREE from "three";
import type { JungleConnection } from "../net/connection";
import { T_WATER } from "../net/ground";
import type { WorldInfo, WorldStore } from "../net/world-store";
import { buildAnimals } from "./animals";
import { attachInput, buildRig } from "./camera";
import { createDirector } from "./director";
import { Heights } from "./heights";
import { buildInset } from "./inset";
import { buildLand } from "./land";
import { buildMinimap } from "./minimap";
import type { ModelBank } from "./model-bank";
import { createNoise } from "./noise";
import { buildOverlay, type Moment } from "./overlay";
import { buildPlants } from "./plants";
import { buildPost } from "./post";
import { buildProps } from "./props";
import type { Uniforms } from "./shader";
import { createShow } from "./show";
import { buildSky } from "./sky";
import type { Sound } from "./sound";
import { MAX_PITCH, MIN_DIST, MIN_PITCH, maxDist, type Stage, type ViewState } from "./stage";
import type { Photos } from "./textures";

// One jungle on screen: builds the scene for a world (a season's ground) and draws it every frame from the store, about
// 300 ms behind the server. Ported from the frame and input sections of assets/world-demo/view3d.js. A new season is a
// new world: the caller takes this one down and builds another; the renderer, the models and the pictures carry over.

export interface JungleViewOptions {
  readonly store: WorldStore;
  readonly world: WorldInfo;
  readonly connection: JungleConnection;
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;
  /** Shader values every material reads. Kept across seasons: a model file's material is patched once, against these. */
  readonly uniforms: Uniforms;
  readonly bank: ModelBank;
  readonly photos: Photos | null;
  readonly sound: Sound;
  readonly glCanvas: HTMLCanvasElement;
  readonly overlayCanvas: HTMLCanvasElement;
  /** Address options for the first view: `at` (landmark id or "x,y"), `zoom`, `turn`, `tilt`, `cam=free`, `follow` (species), `gfx`, `post=0`. */
  readonly params: URLSearchParams;
  /** Called once the first frame is on screen. */
  onFirstFrame(): void;
}

export interface JungleView {
  dispose(): void;
}

/** The species list as plain text, to look up a name from the address. */
const SPECIES_NAMES: readonly string[] = SPECIES_IDS;
/** Contenders and close-ups start this far from their subject. */
const CLOSE = 24;

export function buildJungleView(o: JungleViewOptions): JungleView {
  const { store, world, connection, renderer, camera, bank, photos, sound, params } = o;
  const N = world.size;
  const u = o.uniforms;
  u.mapN.value = N;
  const scene = new THREE.Scene();
  const noise = createNoise(world.seed);
  const heights = new Heights(world.ground, noise);
  const gfx = params.get("gfx");
  const pinned = gfx === "0" || gfx === "1" || gfx === "2" ? Number(gfx) : null;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const view: ViewState = {
    tgtX: N / 2,
    tgtZ: N / 2,
    tgtY: 0,
    dist: 30,
    yaw: Math.PI / 4,
    pitch: 0.74,
    shake: 0,
    width: 1,
    height: 1,
    dpr: 1,
    detail: pinned ?? 2,
    vt: 0,
    now: performance.now(),
    real: 0,
    calm: reduced.matches,
    jungleTime: 0,
    tick: 0,
    followId: -1,
  };
  const stage: Stage = {
    scene,
    camera,
    renderer,
    u,
    view,
    ground: world.ground,
    landmarks: world.landmarks,
    noise,
    heights,
    bank,
    photos,
  };

  const land = buildLand(stage);
  const plants = buildPlants(stage);
  const sky = buildSky(stage, plants.glowPoints);
  const animals = buildAnimals(stage, store, sky);
  const props = buildProps(stage, store, plants.propMaterial);
  const rig = buildRig(stage);
  const overlay = buildOverlay(stage, store, rig, o.overlayCanvas);
  const minimap = buildMinimap(stage, store);
  const post = buildPost(stage, params.get("post") !== "0");
  const far = maxDist(N);

  // ---------- where the camera starts ----------
  const kapok = world.landmarks.find((m) => m.type === "old-kapok");
  if (kapok) {
    view.tgtX = kapok.x + 6;
    view.tgtZ = kapok.y + 6;
  }
  let followSpecies = params.get("follow");
  const zoomParam = Number(params.get("zoom"));
  if (zoomParam > 0) view.dist = Math.max(MIN_DIST, Math.min(far, 26 / zoomParam));
  const turnParam = params.get("turn");
  if (turnParam !== null && Number.isFinite(Number(turnParam))) view.yaw = (Number(turnParam) * Math.PI) / 180;
  const tiltParam = params.get("tilt");
  if (tiltParam !== null && Number.isFinite(Number(tiltParam)))
    view.pitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, (Number(tiltParam) * Math.PI) / 180));
  const atParam = params.get("at");
  if (atParam || params.get("cam") === "free" || followSpecies) store.ui.set("directorCam", false);
  if (atParam) {
    const m = world.landmarks.find((l) => l.type === atParam);
    const xy = atParam.split(",").map(Number);
    if (m) {
      view.tgtX = m.x;
      view.tgtZ = m.y;
    } else if (xy.length === 2 && xy.every(Number.isFinite)) {
      view.tgtX = xy[0] ?? N / 2;
      view.tgtZ = xy[1] ?? N / 2;
    }
  }
  view.tgtY = heights.groundY(view.tgtX, view.tgtZ);

  // ---------- following, the Director cam, slow motion ----------
  const closeIn = () => {
    if (view.dist > 48) view.dist = CLOSE;
  };
  const followCreature = (id: number) => {
    view.followId = id;
    store.setWatched(id);
  };
  const director = createDirector(store, world.ground, {
    follow(id) {
      followCreature(id);
      closeIn();
    },
    lookAt(x, y) {
      view.followId = -1;
      view.tgtX = x;
      view.tgtZ = y;
      closeIn();
    },
  });
  /** The spectator took the camera: Director cam and following stop. The watched panel stays until it is closed. */
  const manual = () => {
    view.followId = -1;
    if (store.ui.get("directorCam")) {
      store.ui.set("directorCam", false);
      store.ui.set("directorNote", "");
    }
  };

  const cine = { from: 0, until: 0, next: 0, text: "", d0: 0, back: false };
  let lastDist = 0;
  let moment: Moment | null = null;
  const startMoment = (text: string) => {
    if (view.calm || !text || view.now < cine.next) return;
    cine.from = view.now;
    cine.until = view.now + 1700;
    cine.next = view.now + 7000;
    if (!cine.back) cine.d0 = view.dist;
    cine.back = true;
    moment = { text, from: cine.from, until: cine.until };
    store.slowMotion(1700);
    store.ui.set("moment", text);
  };
  const inset = buildInset(stage, store, rig, o.overlayCanvas.parentElement ?? document.body, (id, x, y) => {
    if (id !== null && store.locate(id)) store.view.follow(id);
    else store.view.lookAt(x, y);
  });
  const show = createShow({
    store,
    rig,
    heights,
    sky,
    overlay,
    sound,
    view,
    moment: startMoment,
    inset: (id, x, y, text) => inset.show(id, x, y, text),
  });

  // ---------- "go to the action" ----------
  let hotIndex = -1;
  let hotPressAt = 0;
  let contenderTurn = 0;
  const goToAction = (index: number) => {
    const hot = store.ui.get("hot");
    let k = index;
    if (k < 0) k = view.now - hotPressAt < 6000 ? (hotIndex + 1) % Math.max(1, hot.length) : 0;
    hotIndex = k;
    hotPressAt = view.now;
    const h = hot[k];
    manual();
    if (h) {
      if (h.creatureId !== null && store.locate(h.creatureId)) {
        followCreature(h.creatureId);
        if (view.dist > 44) view.dist = 22;
      } else {
        view.tgtX = h.x;
        view.tgtZ = h.y;
        if (view.dist > 60) view.dist = 30;
      }
      return;
    }
    // quiet for now: visit a Contender
    const alive = store.ui.get("contenders").filter((c) => c.alive && store.locate(c.creatureId));
    const c = alive[contenderTurn++ % Math.max(1, alive.length)];
    if (c) {
      followCreature(c.creatureId);
      if (view.dist > 44) view.dist = 22;
    }
  };

  // ---------- what the interface may ask ----------
  store.view = {
    follow(id) {
      manual();
      followCreature(id);
      const at = store.locate(id);
      if (at) {
        view.tgtX = at.x;
        view.tgtZ = at.y;
      }
      if (view.dist > 44) view.dist = 22;
    },
    lookAt(x, y) {
      manual();
      view.tgtX = x;
      view.tgtZ = y;
      if (view.dist > 60) view.dist = 30;
    },
    goToAction,
    setDirectorCam(on) {
      store.ui.set("directorCam", on);
      if (on) director.restart();
      else store.ui.set("directorNote", "");
    },
    zoom(factor) {
      view.dist = Math.max(MIN_DIST, Math.min(far, view.dist * factor));
    },
    wholeMap() {
      manual();
      view.dist = N * 1.05;
      view.pitch = 1.0;
      view.tgtX = N / 2;
      view.tgtZ = N / 2;
    },
    stopWatching() {
      view.followId = -1;
      store.setWatched(null);
    },
    minimapJump(mu, mv) {
      manual();
      const [x, y] = minimap.place(mu, mv);
      view.tgtX = x;
      view.tgtZ = y;
    },
  };

  // ---------- input ----------
  const input = attachInput(stage, rig, o.glCanvas, {
    manual,
    tap(sx, sy) {
      if (store.ui.get("placing") && store.placeListener) {
        const [x, y] = rig.screenToWorld(sx, sy);
        if (x >= 0 && y >= 0 && x < N && y < N) store.placeListener(x, y);
        return;
      }
      const arrow = overlay.hitArrow(sx, sy);
      if (arrow >= 0) {
        goToAction(arrow);
        return;
      }
      const t = animals.pick(sx, sy, rig.project);
      if (t) {
        manual();
        followCreature(t.id);
      }
    },
    goToAction,
    togglePanels: () => store.ui.set("panelsHidden", !store.ui.get("panelsHidden")),
  });

  // ---------- size ----------
  function resize(): void {
    view.dpr = Math.min(view.detail === 0 ? 1 : 2, window.devicePixelRatio || 1);
    view.width = Math.max(1, o.glCanvas.clientWidth || window.innerWidth);
    view.height = Math.max(1, o.glCanvas.clientHeight || window.innerHeight);
    renderer.setPixelRatio(view.dpr);
    renderer.setSize(view.width, view.height, false);
    camera.aspect = view.width / view.height;
    camera.updateProjectionMatrix();
    post.resize();
    overlay.resize();
  }
  resize();
  window.addEventListener("resize", resize);
  const calmChanged = () => {
    view.calm = reduced.matches;
  };
  reduced.addEventListener("change", calmChanged);

  // ---------- detail level: drops by itself when frames run slow (?gfx= pins it) ----------
  let slowFor = 0;
  let fastFor = 0;
  let shownDetail = view.detail;
  const watchFrameTime = (real: number) => {
    if (pinned !== null || real <= 0) return;
    if (real > 0.03) {
      slowFor += real;
      fastFor = 0;
    } else if (real < 0.019) {
      fastFor += real;
      slowFor = 0;
    } else {
      slowFor = Math.max(0, slowFor - real);
      fastFor = 0;
    }
    if (slowFor > 1.5 && view.detail > 0) {
      view.detail--;
      slowFor = 0;
    } else if (fastFor > 12 && view.detail < 2) {
      view.detail++;
      fastFor = 0;
    }
  };

  // ---------- the frame ----------
  let raf = 0;
  let last = 0;
  let disposed = false;
  let firstFrame = true;
  let shownFlood = -1;
  let minimapCanvas: HTMLCanvasElement | null = null;
  let viewAt = 0;
  let hotAt = 0;
  let foodAt = 0;
  let perfAt = 0;
  let frames = 0;
  const followSince = performance.now();

  function keyboard(real: number): void {
    const keys = input.keys;
    const step = view.dist * real * 0.9;
    let fx = 0;
    let fz = 0;
    if (keys.has("arrowleft") || keys.has("a")) fx -= 1;
    if (keys.has("arrowright") || keys.has("d")) fx += 1;
    if (keys.has("arrowup") || keys.has("w")) fz -= 1;
    if (keys.has("arrowdown") || keys.has("s")) fz += 1;
    if (fx || fz) {
      manual();
      view.tgtX += (Math.cos(view.yaw) * fx + Math.sin(view.yaw) * fz) * step;
      view.tgtZ += (-Math.sin(view.yaw) * fx + Math.cos(view.yaw) * fz) * step;
    }
    if (keys.has("q")) view.yaw += real * 1.4;
    if (keys.has("e")) view.yaw -= real * 1.4;
  }

  function camera3(real: number): void {
    if (store.ui.get("directorCam")) director.step(view.now);
    // ?follow=<species>: the first grown one of that kind to come into view
    if (followSpecies) {
      const index = SPECIES_NAMES.indexOf(followSpecies);
      for (const t of store.tracks.values()) {
        if (t.species === index && t.visible && t.deadFor < 0) {
          followCreature(t.id);
          followSpecies = null;
          break;
        }
      }
      if (performance.now() - followSince > 20_000) followSpecies = null;
    }
    if (view.followId >= 0) {
      const at = store.locate(view.followId);
      if (at) {
        const jump = Math.hypot(at.x - view.tgtX, at.y - view.tgtZ) > view.dist * 4 || view.calm;
        const k = jump ? 1 : 1 - Math.exp(-real * 5);
        view.tgtX += (at.x - view.tgtX) * k;
        view.tgtZ += (at.y - view.tgtZ) * k;
        // the Director cam drifts slowly round its subject
        if (store.ui.get("directorCam") && !view.calm) view.yaw += real * 0.07;
      }
    }
    // slow motion on a big moment comes with a slow push in; afterwards the camera eases back, unless the spectator zoomed meanwhile
    if (lastDist && Math.abs(view.dist - lastDist) > 1e-6) cine.back = false;
    if (view.now < cine.until && cine.back && !view.calm) {
      if (view.dist > cine.d0 * 0.78) view.dist *= 1 - real * 0.22;
    } else if (cine.back) {
      if (view.dist < cine.d0 * 0.996) view.dist *= 1 + real * 0.3;
      else cine.back = false;
    }
    lastDist = view.dist;
    if (moment && view.now > moment.until + 600) {
      moment = null;
      store.ui.set("moment", null);
    }
    if (view.shake > 0.3) view.shake *= 0.02 ** real;
    else view.shake = 0;
    view.tgtX = Math.max(0, Math.min(N, view.tgtX));
    view.tgtZ = Math.max(0, Math.min(N, view.tgtZ));
  }

  function frame(now: number): void {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    const real = Math.min(0.05, (now - last) / 1000 || 0);
    last = now;
    view.real = real;
    view.now = now;
    view.vt += real;
    frames++;
    watchFrameTime(real);
    if (view.detail !== shownDetail) {
      shownDetail = view.detail;
      resize();
    }
    keyboard(real);
    const r = store.advance(now);
    view.tick = r;
    view.jungleTime = r / TIME.ticksPerSecond;
    camera3(real);
    rig.place();
    store.setViewRegion(heights.regionAt(view.tgtX, view.tgtZ));
    if (store.floodVersion !== shownFlood) {
      shownFlood = store.floodVersion;
      land.setFlood(store.env.floodLevel);
      minimap.setFlood(store.env.floodLevel);
    }
    if (now - foodAt > 500 && store.plantDirty.size > 0 && store.plantFood) {
      foodAt = now;
      plants.applyFood(store.plantDirty, store.plantFood);
      store.plantDirty.clear();
    }
    plants.showRegions();
    land.showGrass();
    sky.update(store.weatherHere(), hourAtTick(r), store.env.activeEvents.includes("spore-bloom"));
    animals.update();
    props.update();
    show.chunkEvents(store.takeEvents(r));
    show.feedEvents(store.takeHeardFeed());
    post.render();
    overlay.draw(animals.near, moment);
    inset.draw(() => {
      plants.showRegions();
      land.showGrass();
      animals.update();
    });
    if (store.minimapCanvas !== minimapCanvas) {
      minimapCanvas = store.minimapCanvas;
      minimap.attach(minimapCanvas);
    }
    if (minimapCanvas && frames % 2 === 0) minimap.draw();
    if (now - viewAt > 250) {
      viewAt = now;
      const v = rig.visibleChunks();
      connection.setView(v.chunks, v.overview);
    }
    if (now - hotAt > 500) {
      hotAt = now;
      store.refreshHot((x, y) => heights.floodedAt(x, y));
    }
    if (now - perfAt > 1000) {
      const fps = Math.round((frames * 1000) / Math.max(1, now - perfAt));
      perfAt = now;
      frames = 0;
      const old = store.ui.get("perf");
      if (old.fps !== fps || old.detail !== view.detail) store.ui.set("perf", { fps, detail: view.detail });
    }
    sound.update({
      weather: store.weatherHere(),
      night: sky.night(),
      water:
        heights.terrainAt(view.tgtX, view.tgtZ) === T_WATER || heights.waterDistAt(view.tgtX, view.tgtZ) < 6
          ? 0.3
          : 0.05,
      flood: store.env.floodLevel > 0,
      closeness: 26 / view.dist,
    });
    if (firstFrame) {
      firstFrame = false;
      o.onFirstFrame();
    }
  }
  raf = requestAnimationFrame(frame);

  return {
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      input.detach();
      window.removeEventListener("resize", resize);
      reduced.removeEventListener("change", calmChanged);
      minimap.attach(null);
      inset.dispose();
      post.dispose();
      // everything this world made; the models and pictures shared between worlds stay
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.LineSegments) {
          geometries.add(obj.geometry);
          const list: THREE.Material[] = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of list) materials.add(m);
        }
      });
      for (const g of geometries) if (!bank.owns(g)) g.dispose();
      for (const m of materials) if (!bank.owns(m)) m.dispose();
      u.ground.value?.dispose();
      u.ground.value = null;
      scene.clear();
      store.view.stopWatching();
    },
  };
}
