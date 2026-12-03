import { createWorld, hashWorld, step } from "@ecofight/sim";
import { describe, expect, it } from "vitest";
import { decodeWorld, encodeWorld } from "./snapshot-codec";

describe("stored worlds", () => {
  it("come back identical and go on exactly as the original does", async () => {
    const world = createWorld({ seed: 21, size: 80 });
    for (let t = 0; t < 300; t++) step(world, []);
    const bytes = await encodeWorld(world);
    const restored = await decodeWorld(bytes);
    expect(hashWorld(restored)).toBe(hashWorld(world));
    expect(restored.tiles.floraRegrowTick).toBeInstanceOf(Uint32Array);
    expect(restored.tiles.refugeDist).toBeInstanceOf(Uint16Array);
    for (let t = 0; t < 300; t++) {
      step(world, []);
      step(restored, []);
    }
    expect(hashWorld(restored)).toBe(hashWorld(world));
    expect(bytes.byteLength).toBeLessThan(400_000);
  });

  it("refuses damaged bytes", async () => {
    await expect(decodeWorld(new Uint8Array([1, 2, 3, 4]))).rejects.toThrow();
  });
});
