import { ITEM_IDS, TIME } from "@ecofight/shared";
import * as THREE from "three";
import type { WorldStore } from "../net/world-store";
import { C } from "./model-shapes";
import type { Stage } from "./stage";

// Drops and hazards: a handful of ordinary meshes, made when needed. Ported from assets/world-demo/view3d.js.
// A drop is a crate under a parachute until the tick it lands, then the item itself. Carcasses are drawn with the animals.

/** A falling crate comes down this many tiles a second, from no higher than this. */
const FALL_SPEED = 2.5;
const FALL_FROM = 40;

export interface Props {
  update(): void;
}

export function buildProps(stage: Stage, store: WorldStore, propMaterial: THREE.Material): Props {
  const { scene, bank, heights, view } = stage;
  const dropMeshes = new Map<number, { mesh: THREE.Mesh; model: string }>();
  const zoneGroups = new Map<number, THREE.Group>();
  const smokeMat = new THREE.MeshBasicMaterial({
    color: C.rock300,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
  });
  const hornetMat = new THREE.MeshBasicMaterial({ color: C.amber400, transparent: true, opacity: 0.9 });

  return {
    update() {
      const r = view.tick;
      const vt = view.vt;
      for (const [id, entry] of dropMeshes) {
        if (store.items.has(id)) continue;
        scene.remove(entry.mesh);
        dropMeshes.delete(id);
      }
      for (const it of store.items.values()) {
        if (it.kind !== 0) continue;
        const shown = r >= it.firstTick || it.held;
        const landed = r >= it.landsAtTick;
        const want = landed ? (ITEM_IDS[it.what] ?? "drop-crate") : "drop-crate";
        let entry = dropMeshes.get(it.id);
        if (!entry || entry.model !== want) {
          if (entry) scene.remove(entry.mesh);
          const mesh = new THREE.Mesh(bank.geometry(want), bank.material(want, propMaterial));
          mesh.castShadow = true;
          mesh.scale.setScalar(1.5);
          scene.add(mesh);
          entry = { mesh, model: want };
          dropMeshes.set(it.id, entry);
        }
        const secondsLeft = Math.max(0, (it.landsAtTick - r) / TIME.ticksPerSecond);
        const fall = landed ? 0 : Math.min(FALL_FROM, secondsLeft * FALL_SPEED);
        entry.mesh.visible = shown;
        entry.mesh.position.set(it.x, heights.standY(it.x, it.y) + fall, it.y);
        entry.mesh.rotation.z = landed ? 0 : Math.sin(vt * 2.5) * 0.12;
      }

      for (const [id, group] of zoneGroups) {
        if (store.zones.has(id)) continue;
        scene.remove(group);
        zoneGroups.delete(id);
      }
      for (const zone of store.zones.values()) {
        const smoke = zone.kind === 0;
        let group = zoneGroups.get(zone.id);
        if (!group) {
          group = new THREE.Group();
          const geo = bank.geometry(smoke ? "mossy-stone" : "pebbles");
          for (let k = 0; k < (smoke ? 9 : 26); k++) {
            const blob = new THREE.Mesh(geo, smoke ? smokeMat : hornetMat);
            blob.userData.a = k * 2.4;
            blob.userData.r = (0.2 + ((k * 37) % 100) / 125) * zone.radius;
            blob.scale.setScalar(smoke ? 6 + (k % 3) * 2 : 0.5);
            group.add(blob);
          }
          group.position.set(zone.x, heights.groundY(zone.x, zone.y), zone.y);
          scene.add(group);
          zoneGroups.set(zone.id, group);
        }
        for (const blob of group.children) {
          const a0 = typeof blob.userData.a === "number" ? blob.userData.a : 0;
          const reach = typeof blob.userData.r === "number" ? blob.userData.r : 1;
          const a = a0 + vt * (smoke ? 0.25 : 2.5 + (a0 % 2));
          blob.position.set(
            Math.cos(a) * reach,
            smoke ? 1.2 + Math.sin(a * 1.3) : 0.6 + Math.sin(a * 3) * 0.5,
            Math.sin(a) * reach,
          );
        }
      }
    },
  };
}
