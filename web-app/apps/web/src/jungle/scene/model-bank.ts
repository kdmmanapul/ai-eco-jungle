import * as THREE from "three";
import { type GLTF, GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { assetUrl, type ModelOptions, withTimeout } from "./assets";
import { MODEL_PARTS } from "./model-parts";
import { buildModel, C } from "./model-shapes";

// Every model is looked up by canon id. It is either loaded from a .glb or, failing that, built in code; drawing code
// does not care which (documentation/claude/rules/frontend.md).

/** How long the model files get before the jungle starts without the ones still missing. */
const LOAD_TIMEOUT_MS = 20_000;

/**
 * A piece of a model file moves if its name, or the name of a group it sits in, says what it is: "leg_fl",
 * "Leg Front Left", "hindLegR", "head", "tail", "jaw", "wing_l" and the like. Returns the part number, or 0.
 */
function partFromName(name: string): number {
  const words = name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
  const has = (...list: string[]) => list.some((t) => words.includes(t));
  if (!words.length) return 0;
  if (has("jaw", "mouth")) return 7;
  if (has("head", "neck", "skull")) return 5;
  if (has("tail")) return 6;
  const left = has("l", "left", "fl", "bl", "hl", "rl");
  const back = has("back", "hind", "rear", "b", "h", "bl", "br", "hl", "hr", "rl", "rr");
  if (has("wing")) return left ? 8 : 9;
  if (has("leg", "foot", "paw", "arm", "limb", "fl", "fr", "bl", "br", "hl", "hr"))
    return (back ? 3 : 1) + (left ? 0 : 1);
  return 0;
}

/**
 * A model that came as one fused piece (most generated ones do) has no pieces to name, so the parts are found by where
 * they are. `cuts` are fractions of the model's length from tail to nose and of its height: legTop, tail and head for
 * anything on four legs (tail 0 means no tail to wag; legOut keeps the belly of a low-slung animal still), and wing for
 * a bird with its wings spread. Each point also gets a weight that eases from 0 at the joint, so the skin bends there
 * instead of tearing.
 */
function autoParts(
  kind: "four" | "wings",
  cuts: NonNullable<ModelOptions["cuts"]>,
  pos: Float32Array,
  prt: Float32Array,
  piv: Float32Array,
  bend: Float32Array,
): void {
  const n = pos.length / 3;
  const px = (i: number) => pos[i * 3] ?? 0;
  const py = (i: number) => pos[i * 3 + 1] ?? 0;
  const pz = (i: number) => pos[i * 3 + 2] ?? 0;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = 0;
  for (let i = 0; i < n; i++) {
    x0 = Math.min(x0, px(i));
    x1 = Math.max(x1, px(i));
    y1 = Math.max(y1, py(i));
    z1 = Math.max(z1, Math.abs(pz(i)));
  }
  const L = x1 - x0;
  const ease = (t: number) => Math.max(0, Math.min(1, t));
  const set = (i: number, part: number, jx: number, jy: number, jz: number, w: number) => {
    prt[i] = part;
    piv[i * 3] = jx;
    piv[i * 3 + 1] = jy;
    piv[i * 3 + 2] = jz;
    bend[i] = w;
  };
  if (kind === "wings") {
    const root = (cuts.wing || 0.3) * z1;
    let wy = 0;
    let wn = 0;
    for (let i = 0; i < n; i++)
      if (Math.abs(pz(i)) > root) {
        wy += py(i);
        wn++;
      }
    wy = wn ? wy / wn : y1 * 0.6;
    for (let i = 0; i < n; i++) {
      const z = pz(i);
      if (Math.abs(z) > root)
        set(i, z > 0 ? 8 : 9, (x0 + x1) / 2, wy, Math.sign(z) * root, ease((Math.abs(z) - root) / (0.12 * z1)));
    }
    return;
  }
  const legTop = (cuts.legTop ?? 0.45) * y1;
  const tail = x0 + (cuts.tail ?? 0.12) * L;
  const head = x0 + (cuts.head ?? 0.8) * L;
  const out = (cuts.legOut ?? 0) * z1;
  // the legs fall into a front pair and a back pair either side of their middle
  let mid = 0;
  let legCount = 0;
  for (let i = 0; i < n; i++)
    if (py(i) < legTop && px(i) > tail) {
      mid += px(i);
      legCount++;
    }
  mid = legCount ? mid / legCount : (x0 + x1) / 2;
  const hip = [0, 0, 0, 0];
  const cnt = [0, 0, 0, 0];
  const hz = [0, 0, 0, 0];
  const which = (x: number, z: number) => (x > mid ? 0 : 2) + (z > 0 ? 0 : 1);
  for (let i = 0; i < n; i++) {
    const x = px(i);
    const y = py(i);
    const z = pz(i);
    if (y < legTop && x > tail && y > legTop * 0.6) {
      const k = which(x, z);
      hip[k] = (hip[k] ?? 0) + x;
      hz[k] = (hz[k] ?? 0) + z;
      cnt[k] = (cnt[k] ?? 0) + 1;
    }
  }
  for (let i = 0; i < n; i++) {
    const x = px(i);
    const y = py(i);
    const z = pz(i);
    if (x < tail) set(i, 6, tail, y, 0, ease((tail - x) / (0.06 * L)));
    else if (y < legTop && Math.abs(z) >= out) {
      const k = which(x, z);
      const c = cnt[k] ?? 0;
      set(i, k + 1, c ? (hip[k] ?? 0) / c : x, legTop, c ? (hz[k] ?? 0) / c : z, ease((legTop - y) / (0.35 * legTop)));
    } else if (x > head) set(i, 5, head, (legTop + y1) / 2, 0, ease((x - head) / (0.08 * L)));
  }
}

export class ModelBank {
  private readonly geometries = new Map<string, THREE.BufferGeometry>();
  private readonly fileMaterials = new Map<string, THREE.MeshLambertMaterial>();
  private readonly patched = new Set<string>();
  private frozen = false;

  /** The geometry for a canon id: from its file if one loaded, otherwise built in code the first time it is asked for. */
  geometry(id: string): THREE.BufferGeometry {
    let g = this.geometries.get(id);
    if (!g) {
      const parts = MODEL_PARTS[id];
      g = buildModel(parts ? parts() : [["box", C.crimson500, [0, 0.25, 0], [0.5, 0.5, 0.5]]]);
      this.geometries.set(id, g);
    }
    return g;
  }

  /** True when this id is drawn from a model file. */
  hasFile(id: string): boolean {
    return this.fileMaterials.has(id);
  }

  /** True for a geometry or material the bank keeps for every jungle it draws: a scene being taken down leaves it alone. */
  owns(thing: THREE.BufferGeometry | THREE.Material): boolean {
    if (thing instanceof THREE.BufferGeometry) {
      for (const g of this.geometries.values()) if (g === thing) return true;
      return false;
    }
    for (const m of this.fileMaterials.values()) if (m === thing) return true;
    return false;
  }

  /**
   * The material to draw a model with: its own if it came from a file (with `patch` applied once, for wind or
   * movement), otherwise the shared one.
   */
  material(id: string, shared: THREE.Material, patch?: (own: THREE.MeshLambertMaterial) => void): THREE.Material {
    const own = this.fileMaterials.get(id);
    if (!own) return shared;
    if (patch && !this.patched.has(id)) {
      patch(own);
      this.patched.add(id);
    }
    return own;
  }

  /** Loads every listed model file, all at once. A file that fails, or is still not here in time, keeps its code-built shape. */
  async load(models: Record<string, ModelOptions>): Promise<void> {
    const loader = new GLTFLoader();
    const jobs = Object.entries(models).map(async ([id, options]) => {
      try {
        this.adopt(id, await loader.loadAsync(assetUrl(options.file)), options);
      } catch (error) {
        console.warn(`The model file for ${id} could not be used; keeping the built-in shape.`, error);
      }
    });
    await withTimeout(
      Promise.all(jobs).then(() => undefined),
      LOAD_TIMEOUT_MS,
      undefined,
    );
    // a file that turns up after this is ignored rather than swapped in half-way through building the scene
    this.frozen = true;
  }

  /** One geometry and one material per model: every mesh that shares the first mesh's material is merged, in world position. */
  private adopt(id: string, gltf: GLTF, opt: ModelOptions): void {
    if (this.frozen) return;
    gltf.scene.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    gltf.scene.traverse((o) => {
      if (o instanceof THREE.Mesh) meshes.push(o);
    });
    const first = meshes[0];
    if (!first) throw new Error("the file holds no mesh");
    const firstMaterial: THREE.Material | undefined = Array.isArray(first.material)
      ? first.material[0]
      : first.material;
    const pos: number[] = [];
    const nor: number[] = [];
    const uv: number[] = [];
    const col: number[] = [];
    const prt: number[] = [];
    const piv: number[] = [];
    const v = new THREE.Vector3();
    const n = new THREE.Vector3();
    const nm = new THREE.Matrix3();
    const k = opt.scale || 1;
    // `tip` lays a model that came standing on end down along the way it faces (degrees about the sideways axis); `turn` then faces it the right way
    const fix = new THREE.Matrix4()
      .makeRotationY(((opt.turn || 0) * Math.PI) / 180)
      .multiply(new THREE.Matrix4().makeRotationZ(((opt.tip || 0) * Math.PI) / 180))
      .multiply(new THREE.Matrix4().makeScale(k, k, k));
    const M = new THREE.Matrix4();
    for (const m of meshes) {
      const material = Array.isArray(m.material) ? m.material[0] : m.material;
      if (material !== firstMaterial) continue;
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry;
      const P = g.getAttribute("position");
      const Nn = g.hasAttribute("normal") ? g.getAttribute("normal") : null;
      const U = g.hasAttribute("uv") ? g.getAttribute("uv") : null;
      const K = g.hasAttribute("color") ? g.getAttribute("color") : null;
      M.multiplyMatrices(fix, m.matrixWorld);
      nm.getNormalMatrix(M);
      // the named piece's own origin is the joint it turns about
      let part = 0;
      let joint: THREE.Object3D = m;
      for (let o: THREE.Object3D | null = m; o && !part; o = o.parent) {
        part = partFromName(o.name);
        joint = o;
      }
      if (part) v.setFromMatrixPosition(joint.matrixWorld).applyMatrix4(fix);
      else v.set(0, 0, 0);
      const jx = v.x;
      const jy = v.y;
      const jz = v.z;
      for (let i = 0; i < P.count; i++) {
        v.fromBufferAttribute(P, i).applyMatrix4(M);
        pos.push(v.x, v.y, v.z);
        if (Nn) {
          n.fromBufferAttribute(Nn, i).applyMatrix3(nm).normalize();
          nor.push(n.x, n.y, n.z);
        } else nor.push(0, 1, 0);
        uv.push(U ? U.getX(i) : 0, U ? U.getY(i) : 0);
        col.push(K ? K.getX(i) : 1, K ? K.getY(i) : 1, K ? K.getZ(i) : 1);
        prt.push(part);
        piv.push(jx, jy, jz);
      }
    }
    const count = pos.length / 3;
    const position = new Float32Array(pos);
    const pivot = new Float32Array(piv);
    const parts = new Float32Array(prt);
    const bend = new Float32Array(count).fill(1);
    if (opt.length || opt.height || opt.ground) {
      // size it, centre it and stand it on the ground: generated models come centred in a box of their own
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < position.length; i++) {
        lo[i % 3] = Math.min(lo[i % 3] ?? 0, position[i] ?? 0);
        hi[i % 3] = Math.max(hi[i % 3] ?? 0, position[i] ?? 0);
      }
      const [lx = 0, ly = 0, lz = 0] = lo;
      const [hx = 0, hy = 0, hz = 0] = hi;
      const s = opt.length ? opt.length / (hx - lx) : opt.height ? opt.height / (hy - ly) : 1;
      const off = [(-(lx + hx) / 2) * s, -ly * s + (opt.sink || 0), (-(lz + hz) / 2) * s];
      for (let i = 0; i < position.length; i++) {
        position[i] = (position[i] ?? 0) * s + (off[i % 3] ?? 0);
        pivot[i] = (pivot[i] ?? 0) * s + (off[i % 3] ?? 0);
      }
    }
    if (opt.walk) autoParts(opt.walk, opt.cuts ?? {}, position, parts, pivot, bend);
    if (opt.slither) {
      // a snake: every point is labelled by how far along the body it is
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < count; i++) {
        lo = Math.min(lo, position[i * 3] ?? 0);
        hi = Math.max(hi, position[i * 3] ?? 0);
      }
      for (let i = 0; i < count; i++) parts[i] = 10 + ((position[i * 3] ?? 0) - lo) / Math.max(1e-6, hi - lo);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(position, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    // pieces without a telling name move with the body
    g.setAttribute("aPart", new THREE.BufferAttribute(parts, 1));
    g.setAttribute("aPivot", new THREE.BufferAttribute(pivot, 3));
    g.setAttribute("aBend", new THREE.BufferAttribute(bend, 1));
    g.setAttribute("aBark", new THREE.Float32BufferAttribute(new Float32Array(count), 1));
    g.computeBoundingSphere();
    // drawn with the same simple shading as everything else, keeping the file's own picture and colour
    const textured =
      firstMaterial instanceof THREE.MeshStandardMaterial || firstMaterial instanceof THREE.MeshBasicMaterial
        ? firstMaterial
        : null;
    const own = new THREE.MeshLambertMaterial({
      map: textured?.map ?? null,
      color: textured ? textured.color.clone() : new THREE.Color(1, 1, 1),
      vertexColors: true,
      alphaTest: firstMaterial?.alphaTest ?? 0,
      side: firstMaterial?.side ?? THREE.FrontSide,
    });
    if (own.map) own.map.anisotropy = 4;
    this.geometries.set(id, g);
    this.fileMaterials.set(id, own);
  }

  dispose(): void {
    for (const g of this.geometries.values()) g.dispose();
    for (const m of this.fileMaterials.values()) {
      m.map?.dispose();
      m.dispose();
    }
    this.geometries.clear();
    this.fileMaterials.clear();
  }
}
