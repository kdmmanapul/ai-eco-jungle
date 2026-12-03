"use strict";
// ---------------------------------------------------------------------------
// EcoFight world demo: the 2D isometric view. Camera, minimap, input and the frame loop.
// The drawing itself is in scene.js. Loaded only when the address does not say ?view=3d.
// ---------------------------------------------------------------------------
// ---------- camera and drawing ----------
const view = $("view"); let ctx = view.getContext("2d");
let W = 0, H = 0, DPR = 1, zoom = 1, camX = 0, camY = 0, minZoom = 0.01;
const MAX_ZOOM = 3, TILE_MODE_ZOOM = 0.16;
function resize() { DPR = Math.min(2, window.devicePixelRatio || 1); W = innerWidth; H = innerHeight; view.width = Math.round(W * DPR); view.height = Math.round(H * DPR); minZoom = Math.min(W / (N * TW), H / (N * TH)) * 0.92; zoom = Math.max(zoom, minZoom); if (typeof sceneResize === "function") sceneResize(); }
const isoX = (x, y) => (x - y) * HW, isoY = (x, y) => (x + y) * HH;
function centerOn(x, y) { camX = isoX(x, y) - W / 2 / zoom; camY = isoY(x, y) - levelAt(x, y) * LIFT - H / 2 / zoom; }
function screenToWorld(sx, sy) { // raised ground is drawn higher on screen, so step down through the levels to find what is under the pointer
  const ix = camX + sx / zoom, iy = camY + sy / zoom; let x = (ix / HW + iy / HH) / 2, y = (iy / HH - ix / HW) / 2;
  for (let k = 0; k < 3; k++) { const lv = levelAt(x, y); if (!lv) break; const iy2 = iy + lv * LIFT; x = (ix / HW + iy2 / HH) / 2; y = (iy2 / HH - ix / HW) / 2; }
  return [x, y];
}
function onScreen(x, y) { const sx = (isoX(x, y) - camX) * zoom, sy = (isoY(x, y) - camY) * zoom; return sx > -200 && sy > -200 && sx < W + 200 && sy < H + 200; }
function zoomAt(factor, sx, sy) { const z = Math.max(minZoom, Math.min(MAX_ZOOM, zoom * factor)); const ix = camX + sx / zoom, iy = camY + sy / zoom; zoom = z; camX = ix - sx / zoom; camY = iy - sy / zoom; }
function clampCamera() { const cx = camX + W / 2 / zoom, cy = camY + H / 2 / zoom; const mx = Math.max(-N * HW, Math.min(N * HW, cx)), my = Math.max(0, Math.min(N * TH, cy)); camX += mx - cx; camY += my - cy; }

function lookAt(x, y) { manual(); if (zoom < 0.6) zoom = 0.85; centerOn(x, y); }   // jump the camera to a place
function closeIn() { if (zoom < 0.55) zoom = 0.85; }                                // make sure the camera is near enough to see an animal
function mapChanged() { buildMini(); }                                               // the map picture changed (the flood moved)
const closeness = () => zoom, sceneNight = () => sceneStats.night, sceneWater = () => sceneStats.water;                                                        // how near the camera is, for sound volume

// ---------- minimap ----------
const mini = $("mini"), mctx = mini.getContext("2d"); let miniBase = null;
function buildMini() { if (!miniBase) { miniBase = document.createElement("canvas"); miniBase.width = 400; miniBase.height = 200; } const g = miniBase.getContext("2d"), k = 400 / (N * TW); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, 400, 200); g.imageSmoothingQuality = "high"; g.setTransform(HW * k, HH * k, -HW * k, HH * k, 200, 0); g.drawImage(mapBitmap, 0, 0); }
function drawMini() {
  const k = 400 / (N * TW); mctx.clearRect(0, 0, 400, 200); mctx.drawImage(miniBase, 0, 0);
  mctx.fillStyle = "#F5B841"; for (const c of contenders) if (c.alive) mctx.fillRect(isoX(ax[c.id], ay[c.id]) * k + 200 - 3, isoY(ax[c.id], ay[c.id]) * k - 3, 6, 6);
  mctx.fillStyle = "#F4EFE3"; for (const m of landmarks) mctx.fillRect(isoX(m.x, m.y) * k + 200 - 1.5, isoY(m.x, m.y) * k - 1.5, 3, 3);
  mctx.strokeStyle = "#F4EFE3"; mctx.lineWidth = 2; mctx.strokeRect(camX * k + 200, camY * k, Math.max(3, W / zoom * k), Math.max(3, H / zoom * k));
}
function miniJump(e) { const b = mini.getBoundingClientRect(), k = 400 / (N * TW), mx = (e.clientX - b.left) / b.width * 400, my = (e.clientY - b.top) / b.height * 200; manual(); camX = (mx - 200) / k - W / 2 / zoom; camY = my / k - H / 2 / zoom; }
mini.addEventListener("pointerdown", e => { mini.setPointerCapture(e.pointerId); miniJump(e); });
mini.addEventListener("pointermove", e => { if (e.buttons) miniJump(e); });

// ---------- input ----------
const pointers = new Map(); let dragMoved = 0, pinchDist = 0;
view.addEventListener("pointerdown", e => { view.setPointerCapture(e.pointerId); pointers.set(e.pointerId, [e.clientX, e.clientY]); dragMoved = 0; view.classList.add("dragging"); if (pointers.size === 2) { const p = [...pointers.values()]; pinchDist = Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]); } });
view.addEventListener("pointermove", e => {
  const prev = pointers.get(e.pointerId); if (!prev) return; const dx = e.clientX - prev[0], dy = e.clientY - prev[1]; pointers.set(e.pointerId, [e.clientX, e.clientY]);
  if (pointers.size === 1) { dragMoved += Math.abs(dx) + Math.abs(dy); if (dragMoved > 4) manual(); camX -= dx / zoom; camY -= dy / zoom; }
  else if (pointers.size === 2) { const p = [...pointers.values()], d = Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]); if (pinchDist > 0) zoomAt(d / pinchDist, (p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2); pinchDist = d; dragMoved = 99; }
});
function endPointer(e) { if (!pointers.has(e.pointerId)) return; pointers.delete(e.pointerId); if (pointers.size === 0) { view.classList.remove("dragging"); if (dragMoved <= 4) { if (placing) placeDrop(e.clientX, e.clientY); else if (!hitArrow(e.clientX, e.clientY)) pick(e.clientX, e.clientY); } } }
view.addEventListener("pointerup", endPointer); view.addEventListener("pointercancel", endPointer);
view.addEventListener("wheel", e => { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY); }, { passive: false });
const keys = new Set();
addEventListener("keydown", e => { const k = e.key.toLowerCase(); keys.add(k); if (e.key === "+" || e.key === "=") zoomAt(1.25, W / 2, H / 2); if (e.key === "-") zoomAt(0.8, W / 2, H / 2); if (k === "h") toggleUI(); if (k === "escape") setPlacing(null); if (e.code === "Space") { e.preventDefault(); goAction(-1); } });
addEventListener("keyup", e => keys.delete(e.key.toLowerCase()));
function pick(sx, sy) {
  let best = -1, bestD = 34 * 34;
  for (let i = 0; i < highWater; i++) { if (astate[i] === S_FREE || astate[i] === S_DEAD) continue; const dx = (isoX(rx[i], ry[i]) - camX) * zoom - sx, dy = (isoY(rx[i], ry[i]) - rel[i] * LIFT - camY) * zoom - 14 * zoom - sy, d = dx * dx + dy * dy; if (d < bestD) { bestD = d; best = i; } }
  manual(); follow = best;
}
function watch(i) { manual(); follow = i; if (zoom < 0.7) zoom = 0.9; centerOn(ax[i], ay[i]); }
$("zin").onclick = () => zoomAt(1.5, W / 2, H / 2);
$("zout").onclick = () => zoomAt(1 / 1.5, W / 2, H / 2);
$("zall").onclick = () => { manual(); zoom = minZoom; centerOn(N / 2, N / 2); };
$("dircam").onclick = () => { dirCam = !dirCam; dirAt = 0; syncDirCam(); };

// ---------- main loop ----------
let last = 0;
function frame(now) {
  const real = Math.min(0.05, (now - last) / 1000 || 0); last = now; realNow = now;
  const pan = 700 * real / zoom; let panned = false; if (keys.has("arrowleft") || keys.has("a")) { camX -= pan; panned = true; } if (keys.has("arrowright") || keys.has("d")) { camX += pan; panned = true; } if (keys.has("arrowup") || keys.has("w")) { camY -= pan; panned = true; } if (keys.has("arrowdown") || keys.has("s")) { camY += pan; panned = true; } if (panned) manual();
  advance(real); updateDirCam();
  if (follow >= 0 && astate[follow] !== S_FREE) { // glide toward the animal being followed; jump if it is far off screen
    const dx = isoX(rx[follow], ry[follow]) - (camX + W / 2 / zoom), dy = isoY(rx[follow], ry[follow]) - rel[follow] * LIFT - (camY + H / 2 / zoom), k = Math.hypot(dx, dy) * zoom > Math.max(W, H) * 1.5 || calm ? 1 : 1 - Math.exp(-real * 5); camX += dx * k; camY += dy * k; }
  clampCamera(); updateScene(real); draw(); drawPip(); drawMini(); updateUI(now); updateShow(now, real); updateAudio(real);
  requestAnimationFrame(frame);
}
async function start() {
  const loading = $("loading");
  try {
    await loadSprites(); await new Promise(r => setTimeout(r, 30));
    startWorld(); initScene(); buildMini(); resize(); addEventListener("resize", resize);
    let home = -1; for (let i = 0; i < highWater; i++) if (SPEC[asp[i]].key === "capybara") { home = i; break; }
    zoom = Math.max(minZoom, Math.min(0.8, W / 1400)); if (home >= 0) centerOn(ax[home], ay[home]); else centerOn(N / 2, N / 2);
    // address options that set up the camera: &zoom=1.2 &at=skull-rock (or &at=640,300) &cam=free &follow=jaguar
    if (Q.get("zoom")) zoom = Math.max(minZoom, Math.min(MAX_ZOOM, +Q.get("zoom") || zoom));
    if (Q.get("at")) { const at = Q.get("at"), m = landmarks.find(o => o.type === at), xy = at.split(","); dirCam = false; syncDirCam(); if (m) centerOn(m.x, m.y); else if (xy.length === 2) centerOn(+xy[0] || N / 2, +xy[1] || N / 2); }
    if (Q.get("cam") === "free") { dirCam = false; syncDirCam(); }
    if (Q.get("follow")) { const sp = SPEC.find(o => o.key === Q.get("follow")); if (sp) for (let i = 0; i < highWater; i++) if (asp[i] === sp.id && aage[i] > ADULT) { const z = zoom; watch(i); zoom = z; centerOn(ax[i], ay[i]); break; } }
    if (Q.get("show") === "pip") setTimeout(() => pipShow(contenders[0].id, 0, 0, contenders[0].name + " is hunting"), 300);
    if (Q.get("show") === "cine") setTimeout(() => { const p = screenToWorld(W / 2, H / 2); cineNext = 0; startCine(p[0], p[1], "Kira strikes"); }, 300);
    loading.remove(); requestAnimationFrame(frame);
  } catch (err) { loading.textContent = "Could not start: " + err.message + ". Open this file from the assets folder so it can find the SVG files next to it."; }
}
