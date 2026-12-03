"use strict";
// ---------------------------------------------------------------------------
// EcoFight world demo: the show around the jungle.
//   where the action is, and the shortcuts that take you there
//   the other spectators (made up here; real in the game)
//   sponsoring an animal, and the records board
// Nothing in this file changes what the animals do, so Math.random is fine.
// ---------------------------------------------------------------------------

// ---------- drawing helpers both views use ----------
function label(text, sx, sy, color, size) { ctx.font = "600 " + (size || 12) + "px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(18,24,27,.85)"; ctx.strokeText(text, sx, sy); ctx.fillStyle = color; ctx.fillText(text, sx, sy); }
function bubble(x, y, kind) { // a small speech bubble with its tail on the animal
  const w = 22, hh = 18, bx = x - w / 2, by = y - hh - 7, hot = kind === "hunt" || kind === "fight";
  ctx.fillStyle = hot ? "#E4572E" : "#F4EFE3"; ctx.strokeStyle = "rgba(18,24,27,.6)"; ctx.lineWidth = 1.5; ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(bx, by, w, hh, 6); else ctx.rect(bx, by, w, hh);
  ctx.moveTo(x - 4, by + hh - 0.5); ctx.lineTo(x, by + hh + 6); ctx.lineTo(x + 4, by + hh - 0.5); ctx.fill(); ctx.stroke();
  if (kind === "fear" || kind === "hunt" || kind === "fight") { ctx.font = "800 13px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.fillStyle = hot ? "#F4EFE3" : "#E4572E"; ctx.fillText(kind === "fight" ? "#!" : kind === "hunt" ? "!" : "!!", x, by + 13.5); }
  else if (kind === "poison") { ctx.fillStyle = "#C8324B"; ctx.beginPath(); ctx.arc(x, by + 9, 5, 0, 6.283); ctx.fill(); ctx.strokeStyle = "#F4EFE3"; ctx.beginPath(); ctx.moveTo(x - 2.5, by + 6.5); ctx.lineTo(x + 2.5, by + 11.5); ctx.moveTo(x + 2.5, by + 6.5); ctx.lineTo(x - 2.5, by + 11.5); ctx.stroke(); }
  else ctx.drawImage(spriteCanvas(SPRITES[kind === "hurt" ? "health" : kind], 1, false), x - 7, by + 2, 14, 14);
}
const nameOf = i => aname[i] >= 0 && contenders[aname[i]] ? contenders[aname[i]].name : "The " + SPEC[asp[i]].label;

// ---------- where the action is ----------
const hot = [];        // the liveliest things going on, best first: { id (animal, or -1 for a place), x, y, text, score }
const recent = [];     // things that just happened and are still worth a look: the same, plus `until`
const arrows = [];     // screen positions of the arrows drawn this frame: x, y, index into hot
let hotIndex = -1, hotPressAt = 0, sponsored = -1, hintUntil = 0, showAt = 0, legendAt = 0;
const label1 = i => i === sponsored ? "Your " + SPEC[asp[i]].label : aname[i] >= 0 && contenders[aname[i]] ? contenders[aname[i]].name : "A " + SPEC[asp[i]].label;
function note(id, x, y, text, score, seconds) { recent.push({ id, x, y, text, score, until: realNow + seconds * 1000 }); if (recent.length > 30) recent.shift(); }
function refreshHot() {
  const list = [];
  for (let i = 0; i < highWater; i++) { // live: hunts, fights, and any Contender (or your sponsored animal) in trouble
    const st = astate[i], star = aname[i] >= 0 || i === sponsored; if ((st !== S_HUNT && st !== S_FIGHT && !star) || st === S_FREE || st === S_DEAD) continue;
    let text, sc;
    if (st === S_HUNT) {
      const j = atgt[i]; if (j < 0 || astate[j] === S_FREE || astate[j] === S_DEAD) continue; const d = Math.hypot(ax[j] - ax[i], ay[j] - ay[i]); if (d > 9) continue;
      const k = SPEC[asp[i]].key, starJ = aname[j] >= 0 || j === sponsored; sc = 3 + (k === "jaguar" ? 2 : k === "python" ? 0.5 : 1.5) + (9 - d) * 0.3 + (star || starJ ? 10 : 0) + (i === sponsored || j === sponsored ? 4 : 0);
      text = label1(i) + " is hunting " + (starJ ? label1(j).replace(/^Your/, "your") : "a " + SPEC[asp[j]].label);
    }
    else if (st === S_FIGHT) { const j = atgt[i]; if (!star && j >= 0 && j < i && astate[j] === S_FIGHT) continue; sc = 4 + (star ? 10 : 0); text = star ? label1(i) + " is fighting a rival" : "Two " + SPEC[asp[i]].label + "s are fighting"; }
    else if (awet[i] > 1) { sc = 12; text = label1(i) + " is caught in the flood"; }
    else if (st === S_FLEE) { sc = 9; text = label1(i) + " is running for it"; }
    else if (apoison[i] > 0) { sc = 7; text = label1(i) + " is poisoned"; }
    else if (ahealth[i] < 45) { sc = 7; text = label1(i) + " is badly hurt"; }
    else continue;
    list.push({ id: i, x: ax[i], y: ay[i], text, score: sc });
  }
  for (let k = recent.length - 1; k >= 0; k--) { if (realNow > recent[k].until) recent.splice(k, 1); else list.push(recent[k]); }
  list.sort((a, b) => b.score - a.score);
  hot.length = 0; for (const h of list) { if (hot.length >= 5) break; if (h.id < 0 || !hot.some(o => o.id === h.id)) hot.push(h); }
  // the chips in the action bar; the share of the crowd on each one is made up from its score
  const total = hot.reduce((a, h) => a + h.score, 0) || 1; let html = "";
  for (let k = 0; k < hot.length && k < 3; k++) html += '<button data-k="' + k + '" title="Go there (key ' + (k + 1) + ')"><b>' + (k + 1) + "</b>" + (k === 0 ? "<kbd>Space</kbd>" : "") + "<span>" + hot[k].text + '</span><span class="n">' + Math.max(3, Math.round(viewers * 0.7 * hot[k].score / total)).toLocaleString() + " watching</span></button>";
  $("hotlist").innerHTML = html || '<button data-k="0" title="Go there"><kbd>Space</kbd><span>Quiet for now: visit a Contender</span></button>';
}
function goAction(k) { // k is an index into the list, or -1 for "the best one; again for the next"
  if (k < 0) k = realNow - hotPressAt < 6000 ? (hotIndex + 1) % Math.max(1, hot.length) : 0;
  hotIndex = k; hotPressAt = realNow; hideHint();
  let h = hot[k];
  if (!h) { const alive = contenders.filter(c => c.alive); if (!alive.length) return; const c = alive[(Math.random() * alive.length) | 0]; h = { id: c.id, x: ax[c.id], y: ay[c.id] }; }
  if (h.id >= 0 && astate[h.id] !== S_FREE && astate[h.id] !== S_DEAD) watch(h.id); else lookAt(h.x, h.y);
}
function drawArrows() { // when the action is off screen, an arrow at the edge points to it; click it to go
  arrows.length = 0; const cx = W / 2, cy = H / 2;
  for (let k = 0; k < hot.length && k < 3; k++) {
    const h = hot[k], live = h.id >= 0 && astate[h.id] !== S_FREE, x = live ? rx[h.id] : h.x, y = live ? ry[h.id] : h.y, sx = scrX(x, y), sy = scrY(x, y);
    if (sx >= 0 && sx <= W && sy >= 0 && sy <= H) continue;
    const dx = sx - cx, dy = sy - cy, t = Math.min((dx > 0 ? cx - 36 : cx - 36) / Math.abs(dx || 1e-6), (dy > 0 ? cy - 76 : cy - 66) / Math.abs(dy || 1e-6)), px = cx + dx * t, py = cy + dy * t, pulse = 1 + 0.08 * Math.sin(vt * 5 + k);
    ctx.save(); ctx.translate(px, py); ctx.scale(pulse, pulse); ctx.fillStyle = k === 0 ? "#F5B841" : "rgba(244,239,227,.94)"; ctx.strokeStyle = "rgba(18,24,27,.7)"; ctx.lineWidth = 2;
    ctx.rotate(Math.atan2(dy, dx)); ctx.beginPath(); ctx.moveTo(26, 0); ctx.lineTo(11, -10); ctx.lineTo(11, 10); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.beginPath(); ctx.arc(0, 0, 14, 0, 6.283); ctx.fill(); ctx.stroke(); ctx.restore();
    ctx.fillStyle = "#12181B"; ctx.font = "700 13px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.fillText(String(k + 1), px, py + 4.5);
    arrows.push(px, py, k);
  }
}
function hitArrow(x, y) { for (let n = 0; n < arrows.length; n += 3) if (Math.hypot(arrows[n] - x, arrows[n + 1] - y) < 26) { goAction(arrows[n + 2]); return true; } return false; }
function hideHint() { if (hintUntil < 0) return; hintUntil = -1; $("hint").style.opacity = "0"; }
$("hotlist").addEventListener("pointerdown", e => { const b = e.target.closest ? e.target.closest("button") : null; if (b) goAction(+b.dataset.k || 0); });
addEventListener("keydown", e => { if (e.key >= "1" && e.key <= "3" && !e.ctrlKey && !e.metaKey && !e.altKey) goAction(+e.key - 1); });

// ---------- the other spectators: made up in this demo ----------
let viewers = 1200, viewerBoost = 0; const REACT = ["😮", "🔥", "💀", "❤️", "👏"];
function react(ch, mine) { // a reaction drifting up over the jungle; yours is bigger
  const box = $("reacts"); if (box.childElementCount > 36) return;
  const el = document.createElement("span"); el.textContent = ch; if (mine) el.className = "mine"; el.style.left = (mine ? 44 + Math.random() * 10 : 6 + Math.random() * 86) + "%"; el.style.animationDuration = (1.8 + Math.random() * 0.9) + "s";
  el.addEventListener("animationend", () => el.remove()); box.appendChild(el);
}
function crowdReact(list, n) { for (let k = 0; k < n; k++) setTimeout(() => react(list[(Math.random() * list.length) | 0], false), Math.random() * 1800); }
$("reactbtns").addEventListener("click", e => { const ch = e.target.dataset ? e.target.dataset.react : ""; if (ch) react(ch, true); });

// ---------- sponsoring: free, one animal at a time; Old Kapok tells you how it gets on ----------
function sponsor(i) { if (sponsored === i) { sponsored = -1; return; } sponsored = i; say("You are sponsoring this " + SPEC[asp[i]].label + ". Old Kapok will tell you how it gets on.", ax[i], ay[i], "good"); }
function tell(text, tone) { const i = sponsored; if (i >= 0) say("Your " + SPEC[asp[i]].label + " " + text + ".", ax[i], ay[i], tone); }
$("infobody").addEventListener("pointerdown", e => { if (e.target.dataset && e.target.dataset.sponsor && follow >= 0) sponsor(follow); });

// ---------- records among the animals alive now ----------
const legendIds = [-1, -1, -1];
function refreshLegends() {
  let h = -1, hk = 0, e = -1, ea = 0, p = -1, pk = 0;
  for (let i = 0; i < highWater; i++) { const st = astate[i]; if (st === S_FREE || st === S_DEAD || SPEC[asp[i]].colony) continue; if (akills[i] > hk) { hk = akills[i]; h = i; } if (aage[i] > ea) { ea = aage[i]; e = i; } if (akids[i] > pk) { pk = akids[i]; p = i; } }
  const row = (k, i, title, value) => i < 0 ? "" : '<div data-k="' + k + '"><img alt="" src="' + SPEC[asp[i]].sprite.src + '"><span>' + title + ": " + label1(i).replace(/^A /, "a ").replace(/^Your /, "your ") + '</span><span class="pts">' + value + "</span></div>";
  legendIds[0] = h; legendIds[1] = p; legendIds[2] = e;
  $("legendlist").innerHTML = row(0, h, "Top hunter", hk + (hk === 1 ? " kill" : " kills")) + row(1, p, "Most young", pk) + row(2, e, "Eldest", (ea / 240).toFixed(1) + " days");
  $("lgsub").textContent = h >= 0 ? SPEC[asp[h]].label + ", " + hk + (hk === 1 ? " kill" : " kills") : "";
}
$("legendlist").addEventListener("pointerdown", e => { const i = legendIds[+e.target.dataset.k]; if (i >= 0 && astate[i] !== S_FREE && astate[i] !== S_DEAD) watch(i); });

// ---------- what just happened, as the show sees it ----------
function showEvent(type, a, b, c) {
  switch (type) {
    case "strike": {
      const star = aname[a] >= 0 || aname[b] >= 0 || a === sponsored || b === sponsored;
      if (c === "kill") { note(a, ax[a], ay[a], label1(a) + " took " + (aname[b] >= 0 ? contenders[aname[b]].name : "a " + SPEC[asp[b]].label), star ? 13 : 5, 9); if (star) crowdReact(aname[b] >= 0 ? ["💀", "😱", "😮"] : ["🔥", "😮"], 8); }
      else if (star) crowdReact(c === "miss" ? ["😮", "👏"] : ["😱", "😮"], 5);
      if (aname[a] < 0 && aname[b] < 0) { // Contenders already get their own lines in the feed
        if (a === sponsored) tell(c === "kill" ? "made a kill" : c === "wound" ? "wounded its prey" : c === "kick" ? "was kicked by its prey" : "missed its prey", c === "kill" ? "good" : "");
        if (b === sponsored && c !== "kill") tell(c === "wound" ? "was mauled and got away" : c === "kick" ? "kicked a hunter in the teeth" : "slipped away from a hunter", c === "wound" ? "bad" : "good");
      }
      break; }
    case "hunt": if (aname[a] < 0 && aname[b] < 0) { if (a === sponsored) tell("is on the hunt"); else if (b === sponsored) tell("is being hunted by a " + SPEC[asp[a]].label, "bad"); } break;
    case "death": if (a === sponsored) { say("Your " + SPEC[asp[a]].label + " has died: " + (b === "old-age" ? "of old age" : b === "killed" ? "taken by a hunter" : b) + ".", ax[a], ay[a], "bad"); sponsored = -1; } break;
    case "birth": { const p = aparent[a]; if (p >= 0 && p === sponsored && aname[p] < 0) tell("has a newborn", "good"); if (p >= 0 && aname[p] >= 0 && contenders[aname[p]]) { crowdReact(["❤️"], 4); note(a, ax[a], ay[a], contenders[aname[p]].name + " has a newborn", 6, 12); } break; }
    case "land": note(-1, a, b, "A " + c.replace(/-/g, " ") + " has landed", 6, 14); break;
    case "claim": if (aname[a] >= 0) crowdReact(["👏"], 3); break;
    case "migration": note(-1, a, b, c + " have wandered in", 7, 25); crowdReact(["😮"], 3); break;
    case "fight": if (aname[a] >= 0 || aname[b] >= 0) crowdReact(["😮", "🔥"], 4); break;
    case "fell": note(a, ax[a], ay[a], nameOf(a) + " has fallen", 15, 18); crowdReact(["💀", "😱"], 14); viewerBoost += 180; break;
    case "win": crowdReact(["👏", "🎉"], 18); viewerBoost += 250; break;
    case "flood": crowdReact(["🌊", "😱"], 14); viewerBoost += 400; break;
  }
}
function updateShow(now) {
  if (hintUntil === 0) { hintUntil = now + 12000; if (typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches) $("hint").textContent = "Tap the gold button to jump to the action · tap + to open a panel"; } else if (hintUntil > 0 && now > hintUntil) hideHint();
  if (now - showAt < 500) return; const dt = Math.min(5, (now - showAt) / 1000); showAt = now;
  viewerBoost *= Math.pow(0.5, dt / 25);
  viewers = Math.max(40, Math.round(1150 + 260 * Math.sin(now / 47000) + 90 * Math.sin(now / 9000) + viewerBoost + (floodPhase ? 600 : 0)));
  $("watching").textContent = viewers.toLocaleString() + " watching";
  refreshHot();
  if (Math.random() < 0.18) react(REACT[(Math.random() * REACT.length) | 0], false);   // a crowd is never completely quiet
  if (now - legendAt > 1500) { legendAt = now; refreshLegends(); }
}
