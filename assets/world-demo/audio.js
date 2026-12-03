"use strict";
// ---------------------------------------------------------------------------
// EcoFight world demo: sound, made in the browser with the Web Audio API.
// There are no audio files. It is off until the Sound button is pressed,
// because browsers do not let a page make noise before a click.
// ---------------------------------------------------------------------------
let AC = null, soundOn = false, master = null, noiseBuf = null, audioAt = 0;
const amb = {}, lastPlay = {};

function initAudio() {
  AC = new (window.AudioContext || window.webkitAudioContext)(); master = AC.createGain(); master.gain.value = 0.8; master.connect(AC.destination);
  noiseBuf = AC.createBuffer(1, AC.sampleRate * 2, AC.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  amb.wind = bed("lowpass", 420, 0.6); amb.rain = bed("highpass", 2400, 0.4); amb.water = bed("bandpass", 900, 0.8); amb.rumble = bed("lowpass", 90, 0.7);
}
function bed(type, freq, q) { // a looping layer of filtered noise whose volume follows what is on screen
  const src = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain(); src.buffer = noiseBuf; src.loop = true; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = 0;
  src.connect(f); f.connect(g); g.connect(master); src.start(); return g;
}
function tone(type, f0, f1, dur, vol, delay) {
  const t = AC.currentTime + (delay || 0), o = AC.createOscillator(), g = AC.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.02, dur * 0.2)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
}
function noiseBurst(type, f0, f1, dur, vol, delay) {
  const t = AC.currentTime + (delay || 0), src = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain(); src.buffer = noiseBuf; f.type = type; f.Q.value = 0.9;
  f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f); f.connect(g); g.connect(master); src.start(t, Math.random()); src.stop(t + dur + 0.05);
}
const SOUNDS = { // name -> how to make it, at volume v
  hit: v => { noiseBurst("lowpass", 900, 120, 0.18, 0.5 * v); tone("sine", 140, 60, 0.16, 0.3 * v); },
  whiff: v => noiseBurst("bandpass", 2400, 900, 0.12, 0.18 * v),
  roar: v => { tone("sawtooth", 115, 52, 0.75, 0.22 * v); noiseBurst("lowpass", 520, 140, 0.75, 0.3 * v); },
  growl: v => { tone("sawtooth", 82, 66, 0.5, 0.12 * v); noiseBurst("lowpass", 300, 120, 0.5, 0.14 * v); },
  screech: v => { tone("sawtooth", 2700, 1900, 0.32, 0.06 * v); tone("sawtooth", 2500, 1700, 0.3, 0.05 * v, 0.34); },
  squeak: v => tone("sine", 1350, 520, 0.16, 0.11 * v),
  splash: v => noiseBurst("bandpass", 1900, 450, 0.38, 0.35 * v),
  thunder: v => { noiseBurst("highpass", 3200, 900, 0.1, 0.35 * v); noiseBurst("lowpass", 240, 45, 2.4, 0.9 * v, 0.06); },
  rumble: v => noiseBurst("lowpass", 170, 45, 1.9, 0.22 * v),
  thud: v => { noiseBurst("lowpass", 320, 60, 0.26, 0.6 * v); tone("sine", 95, 40, 0.26, 0.4 * v); },
  whistle: v => tone("sine", 1500, 380, 0.9, 0.07 * v),
  chime: v => { tone("sine", 880, 880, 0.14, 0.09 * v); tone("sine", 1320, 1320, 0.22, 0.08 * v, 0.11); },
  sting: v => { tone("triangle", 330, 330, 0.5, 0.2 * v); tone("triangle", 262, 262, 0.5, 0.2 * v, 0.2); tone("triangle", 220, 208, 1.1, 0.22 * v, 0.4); },
  fanfare: v => [262, 330, 392, 523].forEach((f, k) => tone("triangle", f, f, k === 3 ? 0.9 : 0.22, 0.2 * v, k * 0.16)),
  chirp: v => { const base = 2300 + Math.random() * 2300, n = 2 + ((Math.random() * 3) | 0); for (let k = 0; k < n; k++) tone("sine", base * (1 + 0.12 * (k % 2)), base * (0.86 + Math.random() * 0.3), 0.07 + Math.random() * 0.05, 0.045 * v, k * 0.11); },
  cricket: v => { for (let k = 0; k < 3; k++) tone("sine", 4300, 4300, 0.035, 0.022 * v, k * 0.055); },
  croak: v => { tone("square", 175, 150, 0.11, 0.03 * v); tone("square", 165, 140, 0.13, 0.03 * v, 0.17); },
};
// Recorded sounds and music, when assets/audio/manifest.js lists them, take the place of the ones made here.
const FILES = typeof AUDIO_FILES === "object" ? AUDIO_FILES : { sounds: {}, music: {} }, tracks = {};
function playFile(name, vol) { const src = FILES.sounds[name]; if (!src) return false; const a = new Audio(src); a.volume = Math.min(1, vol * 0.8); a.play().catch(() => {}); return true; }
function updateMusic(step) { // one track for the mood of the moment, faded in while the others fade out
  const want = floodPhase && FILES.music.flood ? "flood" : weather === "storm" && FILES.music.storm ? "storm" : sceneNight() > 0.6 && FILES.music.night ? "night" : FILES.music.day ? "day" : "";
  for (const name in FILES.music) { let t = tracks[name]; if (!t) { if (name !== want || !soundOn) continue; t = tracks[name] = new Audio(FILES.music[name]); t.loop = true; t.volume = 0; }   // nothing is downloaded until the sound is turned on
    const goal = soundOn && name === want ? 0.32 : 0, v = t.volume + Math.max(-step * 0.25, Math.min(step * 0.25, goal - t.volume)); t.volume = Math.max(0, Math.min(1, v));
    if (t.volume > 0.001 && t.paused) t.play().catch(() => {}); else if (t.volume <= 0.001 && !t.paused) t.pause(); }
}
function sfx(name, x, y) { // play a sound for something that happened; things off screen stay silent
  if (!soundOn || !(SOUNDS[name] || FILES.sounds[name])) return; if (x !== undefined && !onScreen(x, y)) return;
  if (realNow - (lastPlay[name] || 0) < 90) return; lastPlay[name] = realNow;
  const vol = x === undefined ? 1 : Math.max(0.2, Math.min(1, closeness() * 1.3));
  if (!playFile(name, vol)) SOUNDS[name](vol);
}
function updateAudio() { // ambience follows the weather, the hour and how much water is in view
  if (realNow - audioAt < 200) return; const step = (realNow - audioAt) / 1000; audioAt = realNow; updateMusic(step); if (!soundOn) return;
  const t = AC.currentTime, near = Math.max(0.25, Math.min(1, closeness() * 1.5)), set = (g, v) => g.gain.setTargetAtTime(v, t, 0.5), night = sceneNight();
  set(amb.wind, 0.04 + (weather === "storm" ? 0.13 : weather === "rain" ? 0.05 : 0)); set(amb.rain, weather === "storm" ? 0.3 : weather === "rain" ? 0.18 : 0);
  set(amb.water, Math.min(0.14, sceneWater() * 0.5) * near); set(amb.rumble, floodPhase ? 0.5 : 0);
  const wet = weather === "rain" || weather === "storm", land = 1 - sceneWater();
  if (Math.random() < step * 1.5 * (1 - night) * (wet ? 0.25 : 1) * land) SOUNDS.chirp(near);
  if (Math.random() < step * 3 * night * land) SOUNDS.cricket(near);
  if ((night > 0.5 || wet) && sceneWater() > 0.04 && Math.random() < step * 0.7) SOUNDS.croak(near);
}
$("sound").onclick = () => {
  if (!AC) { try { initAudio(); } catch (err) { $("sound").textContent = "Sound: unavailable"; return; } }
  soundOn = !soundOn; if (soundOn) AC.resume(); else AC.suspend();
  $("sound").textContent = soundOn ? "Sound: on" : "Sound: off"; $("sound").classList.toggle("on", soundOn);
};
