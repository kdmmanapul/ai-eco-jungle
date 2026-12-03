import { CREATURE_BITS, SPECIES_IDS, WORLD } from "@ecofight/shared";
import * as THREE from "three";
import { chunksPerSide } from "../net/ground";
import { ACT, pose, type Track, type WorldStore, YOUNG_SIZE } from "../net/world-store";
import { inject } from "./shader";
import { PUFF, type Sky } from "./sky";
import { SPECIES_LOOK } from "./species-look";
import { DOTS_FROM, type Stage } from "./stage";

// Animals: one instanced mesh per species, moved by a few lines of shader. Ported from assets/world-demo/view3d.js.
// Where each animal is, which way it goes and what it is doing come from the server, through the store. Which step of
// its walk shows, how it turns, the dust it kicks up and how it tumbles when it dies are decoration made here.

const ANIM_HEAD = `attribute float aPart; attribute float aBend; attribute vec3 aPivot; attribute vec4 iAnim;
vec3 turnZ(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z); }
vec3 turnY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }
vec3 turnX(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z); }`;
// iAnim = (step phase, how fast it is going, pose, how far the body sinks when it lies down); pose: 0 standing, 1 eating, 2 asleep, 3 striking, 4 flying
const ANIM_BODY = `float ph = iAnim.x, gait = iAnim.y, pose = iAnim.z;
bool eat = pose > 0.5 && pose < 1.5, asleep = pose > 1.5 && pose < 2.5, strike = pose > 2.5 && pose < 3.5, flying = pose > 3.5;
if (aPart > 0.5 && aPart < 4.5) { float opp = (aPart < 1.5 || aPart > 3.5) ? 0.0 : 3.14159; float sw = sin(ph + opp) * 0.75 * gait; if (asleep) sw = aPart < 2.5 ? 1.4 : -1.4; if (flying) sw = -1.2; transformed = aPivot + turnZ(transformed - aPivot, sw * aBend); }
else if (aPart > 4.5 && aPart < 5.5) { float nod = eat ? -0.7 + 0.1 * sin(ph * 3.0) : asleep ? -0.45 : strike ? 0.2 : 0.05 * sin(ph * 0.6); transformed = aPivot + turnZ(transformed - aPivot, nod * aBend); }
else if (aPart > 5.5 && aPart < 6.5) { transformed = aPivot + turnY(transformed - aPivot, 0.45 * sin(ph * 0.7 + 1.0) * (asleep ? 0.2 : 1.0) * aBend); }
else if (aPart > 6.5 && aPart < 7.5) { float open = strike ? 0.75 : eat ? 0.22 * abs(sin(ph * 3.0)) : 0.0; transformed = aPivot + turnZ(transformed - aPivot, -open); }
else if (aPart > 7.5 && aPart < 9.5) { float side = aPart < 8.5 ? 1.0 : -1.0; float flap = flying ? sin(ph * 2.2) * 0.8 : -1.3; transformed = aPivot + turnX(transformed - aPivot, -side * flap * aBend); }
else if (aPart > 9.5) { transformed.z += sin(ph * 1.2 - (aPart - 10.0) * 8.0) * 0.1 * (0.25 + gait) * (asleep ? 0.0 : 1.0); }
if (asleep && aPart < 9.5) transformed.y = max(0.02, transformed.y - iAnim.w); else transformed.y += abs(sin(ph)) * 0.035 * gait;`;

/** Most animals of one species drawn at once. Far more than a screen holds; anything beyond it is skipped for the frame. */
const FLOCK_CAP = 1024;
const POSE = { stand: 0, eat: 1, asleep: 2, strike: 3, fly: 4 } as const;
/** A dying animal tumbles onto its side over this long, then lies there. */
const TUMBLE_SECONDS = 0.4;
/** A carcass takes over from the animal that fell once the tumble is done. */
const HANDOVER_MS = 500;

interface Flock {
  mesh: THREE.InstancedMesh;
  matrix: Float32Array;
  anim: Float32Array;
  attr: THREE.InstancedBufferAttribute;
  n: number;
}

interface Herd extends Flock {
  fly: Flock | null;
}

export interface Animals {
  /** Places every animal for the tick being drawn. */
  update(): void;
  /** The animals near the camera this frame, for labels, bubbles and picking. */
  readonly near: Track[];
  /** The animal nearest a point on the screen (within a finger's width), or null. */
  pick(
    sx: number,
    sy: number,
    project: (x: number, y: number, h: number) => readonly [number, number, number],
  ): Track | null;
}

export function buildAnimals(stage: Stage, store: WorldStore, sky: Sky): Animals {
  const { scene, bank, heights, view, u } = stage;
  const moving = { vHead: ANIM_HEAD, vBody: ANIM_BODY };
  const shared = inject(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), moving, u);

  /** One instanced mesh for every animal drawn with this model. */
  const flock = (id: string): Flock => {
    const geo = bank.geometry(id);
    const anim = new Float32Array(FLOCK_CAP * 4);
    const attr = new THREE.InstancedBufferAttribute(anim, 4);
    attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("iAnim", attr);
    const mesh = new THREE.InstancedMesh(
      geo,
      bank.material(id, shared, (own) => inject(own, moving, u)),
      FLOCK_CAP,
    );
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.count = 0;
    scene.add(mesh);
    // safe: an InstancedMesh's matrix attribute is always backed by a Float32Array
    return { mesh, matrix: mesh.instanceMatrix.array as Float32Array, anim, attr, n: 0 };
  };
  // a bird may have a second model, "<id>-flying", with its wings spread: it is drawn with that one while it is in the air
  const herds: Herd[] = SPECIES_LOOK.map((s) => ({
    ...flock(s.id),
    fly: bank.hasFile(`${s.id}-flying`) ? flock(`${s.id}-flying`) : null,
  }));
  const flocks: Flock[] = herds.flatMap((h) => (h.fly ? [h, h.fly] : [h]));

  // the far view: every animal as a dot
  let dotCap = 8192;
  let dotGeo = new THREE.BufferGeometry();
  const makeDots = () => {
    dotGeo.dispose();
    dotGeo = new THREE.BufferGeometry();
    dotGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(dotCap * 3), 3));
    dotGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(dotCap * 3), 3));
    dotGeo.setDrawRange(0, 0);
    dots.geometry = dotGeo;
  };
  const dots = new THREE.Points(
    dotGeo,
    new THREE.PointsMaterial({ size: 3.5, sizeAttenuation: false, vertexColors: true }),
  );
  dots.frustumCulled = false;
  dots.visible = false;
  scene.add(dots);
  makeDots();
  const dotColours = SPECIES_LOOK.map((s) => new THREE.Color(s.dot));
  let dotsTick = -2;
  let dotsWatched = "";

  const near: Track[] = [];
  const m4 = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const posV = new THREE.Vector3();
  const scaleV = new THREE.Vector3();
  const euler = new THREE.Euler();
  const per = chunksPerSide(heights.n);
  let drawNo = 0;

  /** Writes one instance lying on its side (t from 0 standing to 1 down). */
  const layDown = (f: Flock, x: number, y: number, z: number, yaw: number, size: number, t: number, sunk: number) => {
    if (f.n >= FLOCK_CAP) return;
    euler.set(t * 1.45, -yaw, 0, "YXZ");
    quat.setFromEuler(euler);
    m4.compose(posV.set(x, y + 0.12 * t * size - sunk * 0.3, z), quat, scaleV.setScalar(size * (1 - 0.5 * sunk)));
    m4.toArray(f.matrix, f.n * 16);
    const q = f.n * 4;
    f.anim[q] = 0;
    f.anim[q + 1] = 0;
    f.anim[q + 2] = POSE.stand;
    f.anim[q + 3] = 0;
    f.n++;
  };

  /** Writes one upright instance, turned to face `yaw`. */
  const stand = (
    f: Flock,
    x: number,
    y: number,
    z: number,
    yaw: number,
    size: number,
    ph: number,
    gait: number,
    pose_: number,
    sink: number,
  ) => {
    if (f.n >= FLOCK_CAP) return;
    const o = f.n * 16;
    const m = f.matrix;
    const c = Math.cos(yaw) * size;
    const sn = Math.sin(yaw) * size;
    m[o] = c;
    m[o + 1] = 0;
    m[o + 2] = sn;
    m[o + 3] = 0;
    m[o + 4] = 0;
    m[o + 5] = size;
    m[o + 6] = 0;
    m[o + 7] = 0;
    m[o + 8] = -sn;
    m[o + 9] = 0;
    m[o + 10] = c;
    m[o + 11] = 0;
    m[o + 12] = x;
    m[o + 13] = y;
    m[o + 14] = z;
    m[o + 15] = 1;
    const q = f.n * 4;
    f.anim[q] = ph;
    f.anim[q + 1] = gait;
    f.anim[q + 2] = pose_;
    f.anim[q + 3] = sink;
    f.n++;
  };

  function updateDots(all: boolean): void {
    // the overview arrives once a second, so the dots are only rebuilt when it, or the set of chunks drawn in full, changes
    const watchedKey = all ? "all" : store.watchedKey;
    if (store.overviewTick === dotsTick && watchedKey === dotsWatched) return;
    dotsTick = store.overviewTick;
    dotsWatched = watchedKey;
    const list = store.overview;
    const count = Math.floor(list.length / 3);
    if (count > dotCap) {
      dotCap = count * 2;
      makeDots();
    }
    const P = dotGeo.getAttribute("position");
    const K = dotGeo.getAttribute("color");
    let n = 0;
    for (let i = 0; i < count; i++) {
      const tx = list[i * 3] ?? 0;
      const ty = list[i * 3 + 1] ?? 0;
      // an animal in a chunk this browser is sent in full is already drawn as itself
      if (!all && store.isWatching(Math.floor(ty / WORLD.chunkSize) * per + Math.floor(tx / WORLD.chunkSize))) continue;
      const colour = dotColours[list[i * 3 + 2] ?? 0];
      if (!colour) continue;
      P.setXYZ(n, tx + 0.5, heights.groundY(tx + 0.5, ty + 0.5) + 0.6, ty + 0.5);
      K.setXYZ(n, colour.r, colour.g, colour.b);
      n++;
    }
    dotGeo.setDrawRange(0, n);
    P.needsUpdate = true;
    K.needsUpdate = true;
  }

  function update(): void {
    const { real, vt, dist, tgtX, tgtZ, detail } = view;
    const r = view.tick;
    for (const f of flocks) f.n = 0;
    near.length = 0;
    drawNo++;
    const allDots = dist > DOTS_FROM;
    dots.visible = allDots || store.overviewWanted;
    if (dots.visible) updateDots(allDots);
    if (allDots) {
      for (const f of flocks) f.mesh.count = 0;
      return;
    }
    // animal shadows only matter up close
    const castNow = detail === 2 && dist < 70;
    for (const f of flocks) f.mesh.castShadow = castNow;
    const drawR = Math.max(90, dist * 3);
    const turnK = 1 - Math.exp(-real * 9);
    const easeK = 1 - Math.exp(-real * 6);
    const bubbleR = dist < 75 ? 42 : 0;
    const puffs = real > 0 && detail > 0 && dist < 55;
    const puffR2 = dist * dist * 1.5;
    const now = view.now;

    for (const t of store.tracks.values()) {
      if (!pose(t, r)) continue;
      const x = t.x;
      const z = t.y;
      const dx = x - tgtX;
      const dz = z - tgtZ;
      if (dx > drawR || dx < -drawR || dz > drawR || dz < -drawR) {
        t.visible = false;
        continue;
      }
      const s = SPECIES_LOOK[t.species];
      const h = herds[t.species];
      if (!s || !h) continue;
      const size = s.colony ? 1 : t.bits & CREATURE_BITS.young ? YOUNG_SIZE : 1;
      const ground = heights.groundY(x, z);
      if (t.deadFor >= 0) {
        // tumble onto its side; then its carcass takes over, or (when it leaves none) it sinks away
        if (t.fallen?.adopted && now - t.fallen.at > HANDOVER_MS) continue;
        const sunk = Math.max(0, Math.min(1, t.deadFor - 1.6));
        layDown(
          h,
          x,
          Math.max(ground, heights.wetTop(x, z) - 0.2),
          z,
          t.yaw,
          size,
          Math.min(1, t.deadFor / TUMBLE_SECONDS),
          sunk,
        );
        continue;
      }
      const spdNow = Math.hypot(t.vx, t.vy);
      t.speed += (spdNow - t.speed) * easeK;
      const spd = t.speed;
      // turn smoothly toward the way it is going
      if (spdNow > 0.08) {
        let d = Math.atan2(t.vy, t.vx) - t.yaw;
        d -= Math.round(d / 6.2832) * 6.2832;
        t.yaw += d * turnK;
      }
      const act = t.act;
      t.phase += real * (act === ACT.fight ? 14 : 2 + spd * 5);
      const ph = t.phase * 1.5;
      let y = ground;
      let shown = size;
      let look: number = POSE.stand;
      let gait = Math.min(1.3, spd / s.walk);
      if (act === ACT.strike) t.strikeFor += real;
      else t.strikeFor = 0;
      if (act === ACT.sleep) look = POSE.asleep;
      else if (act === ACT.strike) {
        // a pounce: up and over in under half a second, jaws open
        look = POSE.strike;
        y += Math.sin(Math.min(1, t.strikeFor / 0.45) * Math.PI) * 0.3;
      } else if (act === ACT.fight) {
        look = ((ph * 0.2) | 0) & 1 ? POSE.strike : POSE.stand;
        y += Math.abs(Math.sin(ph * 0.5)) * 0.1;
      } else if (act === ACT.eat || act === ACT.drink) look = POSE.eat;
      if (act === ACT.hide) {
        // up a tree
        y += 2.0;
        shown *= 0.8;
      }
      const flying = s.flies && !s.colony && spdNow > 0.25;
      t.air += ((flying ? 1 : 0) - t.air) * easeK;
      if (s.flies && !s.colony && t.air > 0.02) {
        y += t.air * (0.7 + 0.9 * Math.min(1, spd) + Math.sin(vt * 3 + t.id) * 0.06);
        const hunt = store.hunts.get(t.id);
        const prey = hunt ? store.tracks.get(hunt.preyId) : undefined;
        // a bird of prey climbs while its quarry is far and stoops as it closes
        if (prey?.visible) y += t.air * (Math.min(1, Math.hypot(prey.x - x, prey.y - z) / 7) * 2.6 - 0.6);
        if (t.air > 0.3) look = POSE.fly;
      }
      if (s.hops && spd > 0.15) y += Math.abs(Math.sin(ph * 0.66)) * 0.28;
      const top = heights.wetTop(x, z);
      const inWater = !s.flies && !s.colony && act !== ACT.hide && top > y;
      // wading in the shallows, swimming where it is deep
      if (inWater)
        y = Math.max(
          y,
          top - (s.id === "crocodile" ? 0.1 : s.hops ? 0.05 : 0.22) * shown + Math.sin(vt * 2 + t.id) * 0.015,
        );
      // running kicks up dust, or spray
      if (
        puffs &&
        look !== POSE.fly &&
        !s.colony &&
        spd > s.walk * 1.2 &&
        ((drawNo + t.id) & 7) === 0 &&
        dx * dx + dz * dz < puffR2
      ) {
        if (inWater) sky.addPuff(x, top + 0.05, z, -t.vx * 0.15, 1.3, -t.vy * 0.15, 0.08, 0.5, PUFF.water);
        else sky.addPuff(x, y + 0.05, z, -t.vx * 0.12, 0.25, -t.vy * 0.12, 0.2 * shown, 0.9, PUFF.dust);
      }
      if (look !== POSE.fly && act !== ACT.walk && act !== ACT.run && act !== ACT.swim && spd < 0.05) gait = 0;
      stand(look === POSE.fly && h.fly ? h.fly : h, x, y, z, t.yaw, shown, ph, gait, look, s.sink);
      t.top = y + s.tall * shown;
      if (
        !s.colony &&
        (dx * dx + dz * dz < bubbleR * bubbleR || t.contender >= 0 || t.id === view.followId) &&
        near.length < 400
      )
        near.push(t);
    }

    // insect colonies: a mound or a hive that stays where it is
    for (const k of store.colonies.values()) {
      if (r < k.firstTick && !k.held) continue;
      const h = herds[k.species];
      if (!h || Math.abs(k.x - tgtX) > drawR || Math.abs(k.y - tgtZ) > drawR) continue;
      stand(h, k.x, heights.standY(k.x, k.y), k.y, (k.id * 2.4) % 6.2832, 1, vt * 1.5, 0, POSE.stand, 0);
    }

    // carcasses: the animal that fell, lying where it fell
    for (const it of store.items.values()) {
      if (it.kind !== 1 || (r < it.firstTick && !it.held)) continue;
      const h = herds[it.what];
      if (!h || Math.abs(it.x - tgtX) > drawR || Math.abs(it.y - tgtZ) > drawR) continue;
      if (it.fallen === undefined) {
        it.fallen = store.fallenNear(it.x, it.y, it.what);
        if (it.fallen) {
          it.fallen.adopted = true;
          it.yaw = it.fallen.yaw;
          it.size = it.fallen.size;
        }
      }
      // the animal itself is still tumbling
      if (it.fallen && now - it.fallen.at <= HANDOVER_MS) continue;
      const fx = it.fallen?.x ?? it.x;
      const fz = it.fallen?.y ?? it.y;
      layDown(h, fx, Math.max(heights.groundY(fx, fz), heights.wetTop(fx, fz) - 0.2), fz, it.yaw, it.size, 1, 0);
    }

    for (const f of flocks) {
      f.mesh.count = f.n;
      f.mesh.instanceMatrix.needsUpdate = true;
      f.attr.needsUpdate = true;
    }
  }

  return {
    near,
    update,
    pick(sx, sy, project) {
      let best: Track | null = null;
      let bestD = 34 * 34;
      for (const t of store.tracks.values()) {
        if (!t.visible || t.deadFor >= 0 || SPECIES_LOOK[t.species]?.colony) continue;
        const p = project(t.x, t.y, t.top - 0.2);
        if (p[2] >= 1) continue;
        const d = (p[0] - sx) * (p[0] - sx) + (p[1] - sy) * (p[1] - sy);
        if (d < bestD) {
          bestD = d;
          best = t;
        }
      }
      return best;
    },
  };
}

/** A species index from the wire as its canon id, for looking up a model. */
export function speciesId(index: number): string {
  return SPECIES_IDS[index] ?? "capybara";
}
