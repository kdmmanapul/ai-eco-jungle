// A tiny web server for looking at the art and the world demo: node assets/serve.mjs, then open http://localhost:5173/world-demo.html
// Needed only when the 3D view should load model files (.glb); everything else also works by opening the HTML files directly.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".svg": "image/svg+xml", ".json": "application/json", ".glb": "model/gltf-binary", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav", ".png": "image/png", ".jpg": "image/jpeg", ".css": "text/css" };
const port = Number(process.env.PORT) || 5173;

createServer(async (request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url ?? "/", "http://x").pathname)).replace(/^([/\\])+/, "");
  const file = join(root, path === "" ? "preview.html" : path);
  if (!file.startsWith(root)) { response.writeHead(403).end(); return; }   // never serve anything outside this folder
  try {
    const body = await readFile(file);
    response.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(body);
  } catch {
    response.writeHead(404).end("Not found");
  }
}).listen(port, () => console.log(`EcoFight assets at http://localhost:${port}/world-demo.html?view=3d`));
