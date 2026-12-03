import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { deserialize, serialize, type World, type WorldSnapshot } from "@ecofight/sim";
import { decode, ExtensionCodec, encode } from "@msgpack/msgpack";

// How a world is stored in `world_snapshots.state`: msgpack, then gzip (documentation/architecture/data-model.md).
// msgpack keeps byte arrays as bytes; the tile arrays wider than a byte go through an extension so they come back as
// the same kind of array, which the simulation requires.

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

const WIDE = 1; // extension type: one tag byte (2 = Uint16Array, 4 = Uint32Array), then the array's bytes
const codec = new ExtensionCodec();
codec.register({
  type: WIDE,
  encode(value: unknown): Uint8Array | null {
    if (!(value instanceof Uint16Array) && !(value instanceof Uint32Array)) return null;
    const out = new Uint8Array(1 + value.byteLength);
    out[0] = value.BYTES_PER_ELEMENT;
    out.set(new Uint8Array(value.buffer, value.byteOffset, value.byteLength), 1);
    return out;
  },
  decode(data: Uint8Array): Uint16Array | Uint32Array {
    // An explicit copy into a buffer of its own: the bytes may be a view into a larger pooled buffer (Node's Buffer.slice does not copy),
    // and the wider array must start on an aligned boundary.
    const bytes = new Uint8Array(data.subarray(1));
    return data[0] === 2 ? new Uint16Array(bytes.buffer) : new Uint32Array(bytes.buffer);
  },
});

/** Copies byte arrays out of the decoded message, so the world does not keep the whole message alive or share memory with it. */
function ownBytes(value: unknown): unknown {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (Array.isArray(value)) return value.map(ownBytes);
  if (value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) out[key] = ownBytes(entry);
    return out;
  }
  return value;
}

/** The world as it stands, ready to store. The copy and the encoding happen now; the compression runs off the main thread. */
export async function encodeWorld(world: World): Promise<Uint8Array> {
  const packed = encode(serialize(world), { extensionCodec: codec });
  return gzipAsync(packed);
}

/** A running world from stored bytes. Throws when the bytes are damaged or from a newer engine than this one. */
export async function decodeWorld(state: Uint8Array): Promise<World> {
  const packed = await gunzipAsync(state);
  // safe: `deserialize` checks the schema version and the engine wrote these bytes itself; a damaged row fails in gunzip or decode
  const snapshot = ownBytes(decode(packed, { extensionCodec: codec })) as WorldSnapshot;
  return deserialize(snapshot);
}
