import type { WeatherId } from "@ecofight/shared";
import { type AssetManifest, assetUrl } from "./assets";

// Sound: recorded effects and music from the asset manifest, with a version of each effect made in the browser (Web
// Audio) for when its file is missing. It is off until the spectator turns it on, because browsers do not let a page make
// noise before a click, and nothing is downloaded until then. Ported from assets/world-demo/audio.js.
// Which bird chirps when is decoration; what is played for an event follows the event.

export type SoundName =
  | "hit"
  | "whiff"
  | "roar"
  | "growl"
  | "screech"
  | "squeak"
  | "splash"
  | "thunder"
  | "rumble"
  | "thud"
  | "whistle"
  | "chime"
  | "sting"
  | "fanfare"
  | "chirp"
  | "cricket"
  | "croak";

export interface Ambience {
  weather: WeatherId;
  /** 0 by day, 1 at night. */
  night: number;
  /** How much water is in view, 0 to about 0.3. */
  water: number;
  flood: boolean;
  /** 1 when the camera is close in, falling toward 0 as it pulls away. */
  closeness: number;
}

export interface Sound {
  /** Turns sound on or off. Returns false if this browser cannot make sound at all. */
  setOn(on: boolean): boolean;
  isOn(): boolean;
  /** Plays a sound for something that happened. `volume` 0 to 1. */
  play(name: SoundName, volume?: number): void;
  /** Call a few times a second: ambience and music follow the weather, the hour and what is in view. */
  update(ambience: Ambience): void;
  dispose(): void;
}

interface Synth {
  context: AudioContext;
  master: GainNode;
  noise: AudioBuffer;
  beds: { wind: GainNode; rain: GainNode; water: GainNode; rumble: GainNode };
}

export function createSound(manifest: AssetManifest | null): Sound {
  const files = manifest?.audio ?? { sounds: {}, music: {} };
  const tracks = new Map<string, HTMLAudioElement>();
  const lastPlay = new Map<string, number>();
  let synth: Synth | null = null;
  let on = false;
  let updatedAt = 0;

  function start(): Synth {
    const context = new AudioContext();
    const master = context.createGain();
    master.gain.value = 0.8;
    master.connect(context.destination);
    const noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // a looping layer of filtered noise whose volume follows what is on screen
    const bed = (type: BiquadFilterType, freq: number, q: number) => {
      const src = context.createBufferSource();
      const f = context.createBiquadFilter();
      const g = context.createGain();
      src.buffer = noise;
      src.loop = true;
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      g.gain.value = 0;
      src.connect(f);
      f.connect(g);
      g.connect(master);
      src.start();
      return g;
    };
    return {
      context,
      master,
      noise,
      beds: {
        wind: bed("lowpass", 420, 0.6),
        rain: bed("highpass", 2400, 0.4),
        water: bed("bandpass", 900, 0.8),
        rumble: bed("lowpass", 90, 0.7),
      },
    };
  }

  function tone(s: Synth, type: OscillatorType, f0: number, f1: number, dur: number, vol: number, delay = 0): void {
    const t = s.context.currentTime + delay;
    const o = s.context.createOscillator();
    const g = s.context.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + Math.min(0.02, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(s.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  function burst(s: Synth, type: BiquadFilterType, f0: number, f1: number, dur: number, vol: number, delay = 0): void {
    const t = s.context.currentTime + delay;
    const src = s.context.createBufferSource();
    const f = s.context.createBiquadFilter();
    const g = s.context.createGain();
    src.buffer = s.noise;
    f.type = type;
    f.Q.value = 0.9;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    g.gain.setValueAtTime(Math.max(0.0002, vol), t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(s.master);
    src.start(t, Math.random());
    src.stop(t + dur + 0.05);
  }

  /** How to make each sound here, at volume v, when it has no file. */
  const made: Record<SoundName, (s: Synth, v: number) => void> = {
    hit: (s, v) => {
      burst(s, "lowpass", 900, 120, 0.18, 0.5 * v);
      tone(s, "sine", 140, 60, 0.16, 0.3 * v);
    },
    whiff: (s, v) => burst(s, "bandpass", 2400, 900, 0.12, 0.18 * v),
    roar: (s, v) => {
      tone(s, "sawtooth", 115, 52, 0.75, 0.22 * v);
      burst(s, "lowpass", 520, 140, 0.75, 0.3 * v);
    },
    growl: (s, v) => {
      tone(s, "sawtooth", 82, 66, 0.5, 0.12 * v);
      burst(s, "lowpass", 300, 120, 0.5, 0.14 * v);
    },
    screech: (s, v) => {
      tone(s, "sawtooth", 2700, 1900, 0.32, 0.06 * v);
      tone(s, "sawtooth", 2500, 1700, 0.3, 0.05 * v, 0.34);
    },
    squeak: (s, v) => tone(s, "sine", 1350, 520, 0.16, 0.11 * v),
    splash: (s, v) => burst(s, "bandpass", 1900, 450, 0.38, 0.35 * v),
    thunder: (s, v) => {
      burst(s, "highpass", 3200, 900, 0.1, 0.35 * v);
      burst(s, "lowpass", 240, 45, 2.4, 0.9 * v, 0.06);
    },
    rumble: (s, v) => burst(s, "lowpass", 170, 45, 1.9, 0.22 * v),
    thud: (s, v) => {
      burst(s, "lowpass", 320, 60, 0.26, 0.6 * v);
      tone(s, "sine", 95, 40, 0.26, 0.4 * v);
    },
    whistle: (s, v) => tone(s, "sine", 1500, 380, 0.9, 0.07 * v),
    chime: (s, v) => {
      tone(s, "sine", 880, 880, 0.14, 0.09 * v);
      tone(s, "sine", 1320, 1320, 0.22, 0.08 * v, 0.11);
    },
    sting: (s, v) => {
      tone(s, "triangle", 330, 330, 0.5, 0.2 * v);
      tone(s, "triangle", 262, 262, 0.5, 0.2 * v, 0.2);
      tone(s, "triangle", 220, 208, 1.1, 0.22 * v, 0.4);
    },
    fanfare: (s, v) => {
      [262, 330, 392, 523].forEach((f, k) => {
        tone(s, "triangle", f, f, k === 3 ? 0.9 : 0.22, 0.2 * v, k * 0.16);
      });
    },
    chirp: (s, v) => {
      const base = 2300 + Math.random() * 2300;
      const n = 2 + ((Math.random() * 3) | 0);
      for (let k = 0; k < n; k++)
        tone(
          s,
          "sine",
          base * (1 + 0.12 * (k % 2)),
          base * (0.86 + Math.random() * 0.3),
          0.07 + Math.random() * 0.05,
          0.045 * v,
          k * 0.11,
        );
    },
    cricket: (s, v) => {
      for (let k = 0; k < 3; k++) tone(s, "sine", 4300, 4300, 0.035, 0.022 * v, k * 0.055);
    },
    croak: (s, v) => {
      tone(s, "square", 175, 150, 0.11, 0.03 * v);
      tone(s, "square", 165, 140, 0.13, 0.03 * v, 0.17);
    },
  };

  function playFile(name: string, volume: number): boolean {
    const file = files.sounds[name];
    if (!file) return false;
    const a = new Audio(assetUrl(file));
    a.volume = Math.max(0, Math.min(1, volume * 0.8));
    a.play().catch(() => {});
    return true;
  }

  /** One track for the mood of the moment, faded in while the others fade out. */
  function updateMusic(step: number, ambience: Ambience): void {
    const has = (name: string) => files.music[name] !== undefined;
    const want =
      ambience.flood && has("flood")
        ? "flood"
        : ambience.weather === "storm" && has("storm")
          ? "storm"
          : ambience.night > 0.6 && has("night")
            ? "night"
            : has("day")
              ? "day"
              : "";
    for (const [name, file] of Object.entries(files.music)) {
      let t = tracks.get(name);
      if (!t) {
        // nothing is downloaded until the sound is turned on and this track is the one wanted
        if (name !== want || !on) continue;
        t = new Audio(assetUrl(file));
        t.loop = true;
        t.volume = 0;
        tracks.set(name, t);
      }
      const goal = on && name === want ? 0.32 : 0;
      const v = t.volume + Math.max(-step * 0.25, Math.min(step * 0.25, goal - t.volume));
      t.volume = Math.max(0, Math.min(1, v));
      if (t.volume > 0.001 && t.paused) t.play().catch(() => {});
      else if (t.volume <= 0.001 && !t.paused) t.pause();
    }
  }

  function play(name: SoundName, volume = 1): void {
    if (!on || !synth) return;
    const now = performance.now();
    if (now - (lastPlay.get(name) ?? 0) < 90) return;
    lastPlay.set(name, now);
    if (!playFile(name, volume)) made[name](synth, volume);
  }

  return {
    play,
    isOn: () => on,
    setOn(next) {
      if (next && !synth) {
        try {
          synth = start();
        } catch {
          return false;
        }
      }
      on = next;
      if (synth) {
        if (on) void synth.context.resume();
        else void synth.context.suspend();
      }
      if (!on) for (const t of tracks.values()) t.pause();
      return true;
    },
    update(ambience) {
      const now = performance.now();
      if (now - updatedAt < 200) return;
      const step = Math.min(1, (now - updatedAt) / 1000);
      updatedAt = now;
      updateMusic(step, ambience);
      if (!on || !synth) return;
      const { weather, night, water } = ambience;
      const t = synth.context.currentTime;
      const near = Math.max(0.25, Math.min(1, ambience.closeness * 1.5));
      const set = (g: GainNode, v: number) => g.gain.setTargetAtTime(v, t, 0.5);
      set(synth.beds.wind, 0.04 + (weather === "storm" ? 0.13 : weather === "rain" ? 0.05 : 0));
      set(synth.beds.rain, weather === "storm" ? 0.3 : weather === "rain" ? 0.18 : 0);
      set(synth.beds.water, Math.min(0.14, water * 0.5) * near);
      set(synth.beds.rumble, ambience.flood ? 0.5 : 0);
      const wet = weather === "rain" || weather === "storm";
      const land = 1 - water;
      // the small sounds of the place always come from the browser: a recorded chirp played over and over would sound like a loop
      if (Math.random() < step * 1.5 * (1 - night) * (wet ? 0.25 : 1) * land) made.chirp(synth, near);
      if (Math.random() < step * 3 * night * land) made.cricket(synth, near);
      if ((night > 0.5 || wet) && water > 0.04 && Math.random() < step * 0.7) made.croak(synth, near);
    },
    dispose() {
      on = false;
      for (const t of tracks.values()) {
        t.pause();
        t.removeAttribute("src");
      }
      tracks.clear();
      if (synth) void synth.context.close();
      synth = null;
    },
  };
}
