// Copies the art the site needs from assets/ at the repo root into public/assets/, which is a build output and is not committed.
// assets/ is the source of truth (documentation/claude/rules/assets.md): never edit the copies.
// Runs before `dev` and `build`. Also writes the model, texture and sound lists as JSON, read from the manifest.js files.
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const here = path.dirname(fileURLToPath(import.meta.url));
const source = path.resolve(here, "../../../../assets");
const target = path.resolve(here, "../public/assets");

/** A manifest.js declares one constant; run it in an empty context and read that constant back. */
async function readManifest(file, name) {
  const code = await readFile(path.join(source, file), "utf8");
  const context = vm.createContext({});
  vm.runInContext(`${code}\n;globalThis.__out = ${name};`, context);
  return context.__out;
}

await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });
// items and fauna: the pictures on the drop buttons and beside each Contender
for (const folder of ["models", "textures", "audio", "ui", "brand", "items", "fauna"]) {
  await cp(path.join(source, folder), path.join(target, folder), {
    recursive: true,
    filter: (file) => !file.endsWith("manifest.js"),
  });
}
const manifest = {
  models: await readManifest("models/manifest.js", "MODEL_FILES"),
  textures: await readManifest("textures/manifest.js", "TEXTURE_FILES"),
  audio: await readManifest("audio/manifest.js", "AUDIO_FILES"),
};
await writeFile(path.join(target, "manifest.json"), `${JSON.stringify(manifest, null, 1)}\n`);
console.log(
  `assets synced: ${Object.keys(manifest.models).length} models, ${Object.keys(manifest.audio.sounds).length} sounds`,
);
