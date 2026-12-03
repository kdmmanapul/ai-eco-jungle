import { FLORA_IDS, floraOffset, TUNING, WORLD } from "@ecofight/shared";
import * as THREE from "three";
import { chunksPerSide } from "../net/ground";
import { paintLeafAtlas } from "./model-shapes";
import { at } from "./noise";
import { inject } from "./shader";
import type { Stage } from "./stage";

// Plants, ground clutter and landmarks: one instanced mesh per kind and region. Ported from assets/world-demo/view3d.js.
// Each 50-tile region has its own meshes, so what is out of sight is not drawn. Trees switch to a simpler shape far from
// the camera, and small plants and clutter are only drawn near it: far away they would be smaller than a pixel.

const REGION = 50;
const F_FIG = FLORA_IDS.indexOf("fig-tree") + 1;
const F_GLOW = FLORA_IDS.indexOf("glowcap") + 1;

/** Clutter per terrain: [cumulative chance out of 1000, model id]. Decoration only; nothing depends on it. */
const DECOR_TABLE: readonly (readonly (readonly [number, string])[])[] = [
  // jungle floor
  [
    [70, "fern"],
    [100, "flowers-ember"],
    [120, "flowers-bone"],
    [135, "mossy-stone"],
    [150, "fallen-log"],
    [160, "tree-stump"],
    [180, "pebbles"],
  ],
  // grass
  [
    [110, "tall-grass"],
    [160, "flowers-amber"],
    [200, "flowers-bone"],
    [220, "flowers-ember"],
    [240, "pebbles"],
    [246, "termite-mound"],
  ],
  // water
  [[45, "lily-pad"]],
  // mud
  [
    [50, "pebbles"],
    [110, "reeds"],
    [130, "driftwood"],
    [140, "bones"],
  ],
  // rock
  [
    [70, "pebbles"],
    [110, "mossy-stone"],
    [130, "bones"],
  ],
  // swamp
  [
    [100, "reeds"],
    [150, "fern"],
    [170, "mossy-stone"],
    [190, "driftwood"],
  ],
];

// far away, keep the leaf pictures from thinning out
const LEAF_EDGE =
  "#ifdef USE_MAP\n vec2 texel = vMapUv * 512.0; diffuseColor.a *= 1.0 + 0.35 * max(0.0, 0.5 * log2(max(dot(dFdx(texel), dFdx(texel)), dot(dFdy(texel), dFdy(texel)))));\n#endif";

const DIM: readonly [number, number, number] = [0.42, 0.4, 0.36];
/** A fig tree between crops only loses a little colour: a whole tree gone grey would read as dead. */
const DIM_TREE: readonly [number, number, number] = [0.8, 0.78, 0.7];
const FULL: readonly [number, number, number] = [1, 1, 1];

interface PlantMesh {
  mesh: THREE.InstancedMesh;
  far: THREE.InstancedMesh | null;
}

interface Region {
  x: number;
  z: number;
  full: THREE.InstancedMesh[];
  far: THREE.InstancedMesh[];
  small: THREE.InstancedMesh[];
}

export interface Plants {
  /** The material for things that do not sway (landmarks, drops): leaf pictures, cloud shadows. */
  readonly propMaterial: THREE.MeshLambertMaterial;
  /** x, y, z of every glowing mushroom and glowing landmark, for the lights that show after dark. */
  readonly glowPoints: number[];
  /** Full trees and small plants near the camera, simple trees further off. */
  showRegions(): void;
  /** An eaten plant goes dull until it has grown back. `food` is the store's food-per-tile array. */
  applyFood(chunks: Iterable<number>, food: Uint8Array): void;
}

export function buildPlants(stage: Stage): Plants {
  const { ground, heights, noise, bank, photos, u, scene, view } = stage;
  const N = heights.n;
  const leafSheet = photos?.leaves ?? paintLeafAtlas();

  // Plants sway in the wind, harder when a gust (the same drifting noise as the cloud shadows) passes over them, and no two of a
  // kind are quite the same green. A tree standing between the camera and what it is looking at turns see-through, so the canopy
  // never hides the action: a pattern of its pixels is left out (four in five at most), which needs no sorting and keeps its shadow.
  const plantify = <M extends THREE.Material>(mat: M): M =>
    inject(
      mat,
      {
        vHead:
          "attribute float aBark; uniform float uTime; uniform vec2 uGustOff; uniform float uWind; uniform vec3 uCam; uniform vec3 uTgt; uniform float uCut; uniform sampler2D uGust; varying float vSee; varying float vBark; varying vec3 vObj;",
        vColor:
          "#ifdef USE_INSTANCING\n float vary = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);\n vColor.rgb *= vec3(0.84 + 0.3 * vary, 0.88 + 0.2 * fract(vary * 7.3), 0.82 + 0.26 * fract(vary * 3.1));\n#endif",
        vBody:
          "vBark = aBark; vObj = position;\n vec2 sa = uCam.xz, sb = uTgt.xz - uCam.xz; float st = clamp(dot(instanceMatrix[3].xz - sa, sb) / max(dot(sb, sb), 0.0001), 0.0, 1.0);\n" +
          "float keep = mix(1.0, smoothstep(1.2, 3.6, distance(instanceMatrix[3].xz, sa + sb * st)), uCut);\n vSee = mix(1.0, keep, smoothstep(0.7, 1.3, transformed.y));\n" +
          "float gust = texture2D(uGust, instanceMatrix[3].xz * 0.021 + uGustOff).r;\n" +
          "transformed.x += (sin(uTime * 1.3 + instanceMatrix[3].x * 0.9 + instanceMatrix[3].z * 0.7) * 0.018 + (gust - 0.35) * 0.05) * uWind * transformed.y;\n transformed.z += (cos(uTime * 1.1 + instanceMatrix[3].x * 0.6) * 0.014 + (gust - 0.35) * 0.028) * uWind * transformed.y;",
        fHead:
          "varying float vSee; varying float vBark; varying vec3 vObj; uniform sampler2D uBark; uniform float uPhoto; uniform vec3 uSunDir; uniform vec3 uSunCol;\n const float SEE_GRID[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);",
        fStart:
          "if (vSee < 0.995) { int gx = int(gl_FragCoord.x) & 3, gy = int(gl_FragCoord.y) & 3; if ((SEE_GRID[gy * 4 + gx] + 0.5) / 16.0 > mix(0.15, 1.0, vSee)) discard; }",
        // a trunk or limb wears the bark picture, wrapped twice round it; its own colour only makes one tree a little lighter or darker than the next
        fColor: `${LEAF_EDGE}\n if (uPhoto > 0.5 && vBark > 0.5) diffuseColor.rgb = texture2D(uBark, vec2(atan(vObj.z, vObj.x) * 0.31831, vObj.y * 0.6)).rgb * clamp(vColor.r * 7.0, 0.7, 1.35);`,
        fNormal: "normal = normalize(vNormal);",
        // leaves let some light through: the side of a crown turned away from the sun still glows a little
        fLight:
          "reflectedLight.directDiffuse += uSunCol * diffuseColor.rgb * 0.2 * pow(max(dot(-normal, normalize(mat3(viewMatrix) * uSunDir)), 0.0), 1.5) * (1.0 - uCloudAmt * cloudAt(vWorld.xz));",
        uniforms: {
          uTime: u.time,
          uGustOff: u.gustOff,
          uWind: u.wind,
          uCam: u.cam,
          uTgt: u.tgt,
          uCut: u.cut,
          uGust: u.cloudTex,
          uSunDir: u.sunDir,
          uSunCol: u.sunCol,
          uBark: { value: photos ? photos.bark : u.detail.value },
          uPhoto: { value: photos ? 1 : 0 },
        },
      },
      u,
    );

  // solid parts use the sheet's plain white square
  const leaves = { vertexColors: true, map: leafSheet, alphaTest: 0.42, side: THREE.DoubleSide };
  const plantMat = plantify(new THREE.MeshLambertMaterial(leaves));
  const propMaterial = inject(
    new THREE.MeshLambertMaterial(leaves),
    { fColor: LEAF_EDGE, fNormal: "normal = normalize(vNormal);" },
    u,
  );

  const glowPoints: number[] = [];
  const nr = Math.ceil(N / REGION);
  // "region|model id" -> x, y, z, turn, size, tile for each one
  const groups = new Map<string, number[]>();
  const add = (id: string, x: number, y: number, z: number, turn: number, size: number, tile: number) => {
    const key = `${((z / REGION) | 0) * nr + ((x / REGION) | 0)}|${id}`;
    let g = groups.get(key);
    if (!g) {
      g = [];
      groups.set(key, g);
    }
    g.push(x, y, z, turn, size, tile);
  };
  // on the ground, or floating if it grows on water
  const stand = (x: number, z: number) => heights.standY(x, z) - 0.03;
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const i = r * N + c;
      const f = at(ground.flora, i);
      const hs = noise.hash2(c + 61, r + 23);
      const turn = ((hs & 255) / 255) * 6.283;
      const id = f > 0 && !ground.clear[i] ? FLORA_IDS[f - 1] : undefined;
      if (id) {
        const { ox, oy } = floraOffset(ground.seed, i);
        const x = c + ox;
        const z = r + oy;
        const y = stand(x, z);
        add(id, x, y, z, turn, (f <= F_FIG ? 0.85 : 0.9) + ((hs >> 8) & 63) / 180, i);
        if (f === F_GLOW) glowPoints.push(x, y + 0.3, z);
      } else if (!ground.clear[i] && f === 0) {
        const table = DECOR_TABLE[at(ground.terrain, i)] ?? [];
        const p = noise.hash2(c + 4001, r + 9973) % 1000;
        const pick = table.find((entry) => p < entry[0]);
        if (pick) {
          const x = c + 0.14 + 0.72 * ((hs & 1023) / 1023);
          const z = r + 0.14 + 0.72 * (((hs >> 10) & 1023) / 1023);
          add(pick[1], x, stand(x, z), z, turn, 0.85 + ((hs >> 21) & 63) / 200, -1);
        }
      }
    }
  }

  const plantMeshes: PlantMesh[] = [];
  /** Which mesh (index + 1) and which slot in it holds the plant on each tile; 0 for none. */
  const floraMesh = new Uint16Array(N * N);
  const floraSlot = new Uint32Array(N * N);
  const dimmed = new Uint8Array(N * N);
  const regions: Region[] = [];
  for (let k = 0; k < nr * nr; k++)
    regions.push({ x: ((k % nr) + 0.5) * REGION, z: (((k / nr) | 0) + 0.5) * REGION, full: [], far: [], small: [] });
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const floraIds: readonly string[] = FLORA_IDS;
  for (const [key, g] of groups) {
    const bar = key.indexOf("|");
    const id = key.slice(bar + 1);
    const region = regions[Number(key.slice(0, bar))];
    if (!region) continue;
    const isFlora = floraIds.includes(id);
    const tree = id === "kapok-tree" || id === "fig-tree";
    const count = g.length / 6;
    const mesh = new THREE.InstancedMesh(bank.geometry(id), bank.material(id, plantMat, plantify), count);
    const far = tree ? new THREE.InstancedMesh(bank.geometry(`${id}-far`), plantMat, count) : null;
    const slot = plantMeshes.length + 1;
    for (let k = 0, n = 0; k < g.length; k += 6, n++) {
      m4.compose(
        p.set(at(g, k), at(g, k + 1), at(g, k + 2)),
        q.setFromAxisAngle(up, at(g, k + 3)),
        s.setScalar(at(g, k + 4)),
      );
      mesh.setMatrixAt(n, m4);
      far?.setMatrixAt(n, m4);
      const tile = at(g, k + 5);
      if (isFlora && tile >= 0) {
        floraMesh[tile] = slot;
        floraSlot[tile] = n;
      }
    }
    mesh.castShadow = tree;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    plantMeshes.push({ mesh, far });
    scene.add(mesh);
    (tree ? region.full : region.small).push(mesh);
    if (far) {
      far.computeBoundingSphere();
      far.visible = false;
      scene.add(far);
      region.far.push(far);
    }
  }

  // landmarks: about two and a half tiles across, turned to face the starting camera
  for (const m of stage.landmarks) {
    const mesh = new THREE.Mesh(
      bank.geometry(m.type),
      bank.material(m.type, propMaterial, (own) => inject(own, {}, u)),
    );
    const y = heights.groundY(m.x, m.y);
    mesh.position.set(m.x, y, m.y);
    mesh.rotation.y = -Math.PI / 4;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    if (m.type === "old-kapok" || m.type === "glow-pool")
      glowPoints.push(m.x, y + (m.type === "old-kapok" ? 5.4 : 0.4), m.y);
  }

  const colour = new THREE.Color();
  const per = chunksPerSide(N);
  return {
    propMaterial,
    glowPoints,
    showRegions() {
      const { dist, detail, tgtX, tgtZ } = view;
      const treeR = dist < 140 ? (detail === 0 ? 30 : 40) + dist * 0.55 : -1;
      const smallR = dist < 110 && detail > 0 ? Math.min(85, 36 + dist * 0.8) : dist < 45 ? 36 : -1;
      for (const r of regions) {
        const d = Math.hypot(r.x - tgtX, r.z - tgtZ) - REGION * 0.71;
        const nearTrees = d < treeR;
        const nearSmall = d < smallR;
        for (const m of r.full) m.visible = nearTrees;
        for (const m of r.far) m.visible = !nearTrees;
        for (const m of r.small) m.visible = nearSmall;
      }
    },
    applyFood(chunks, food) {
      const touched = new Set<THREE.InstancedMesh>();
      for (const chunk of chunks) {
        const x0 = (chunk % per) * WORLD.chunkSize;
        const y0 = Math.floor(chunk / per) * WORLD.chunkSize;
        for (let y = y0; y < Math.min(N, y0 + WORLD.chunkSize); y++) {
          for (let x = x0; x < Math.min(N, x0 + WORLD.chunkSize); x++) {
            const tile = y * N + x;
            const slot = at(floraMesh, tile);
            if (!slot) continue;
            const id = FLORA_IDS[at(ground.flora, tile) - 1];
            // a plant that never bears food (the kapok) is never "eaten"
            const eaten = id !== undefined && TUNING.flora[id].maxFood > 0 && food[tile] === 0 ? 1 : 0;
            if (eaten === dimmed[tile]) continue;
            dimmed[tile] = eaten;
            const entry = plantMeshes[slot - 1];
            if (!entry) continue;
            const k = eaten ? (entry.far ? DIM_TREE : DIM) : FULL;
            colour.setRGB(k[0], k[1], k[2]);
            for (const mesh of [entry.mesh, entry.far]) {
              if (!mesh) continue;
              mesh.setColorAt(at(floraSlot, tile), colour);
              touched.add(mesh);
            }
          }
        }
      }
      for (const mesh of touched) if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
  };
}
