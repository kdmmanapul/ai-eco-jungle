import type * as THREE from "three";
import type { Ground, LandmarkPlace } from "../net/ground";
import type { Heights } from "./heights";
import type { ModelBank } from "./model-bank";
import type { Noise } from "./noise";
import type { Uniforms } from "./shader";
import type { Photos } from "./textures";

// What the parts of the scene share. World units: one tile is 1 across; the jungle's x and y are the scene's x and z;
// up is y (documentation/claude/rules/frontend.md, "Drawing in 3D").

/** The camera and the screen. The camera is a point on the ground, looked at from a distance, a turn and a tilt. */
export interface ViewState {
  tgtX: number;
  tgtZ: number;
  tgtY: number;
  dist: number;
  yaw: number;
  pitch: number;
  shake: number;
  /** The canvas in CSS pixels, and how many device pixels each is drawn with. */
  width: number;
  height: number;
  dpr: number;
  /** Detail level: 2 everything, 1 under half the grass and no cast shadows or finishing passes, 0 also no grass and nothing in the air. */
  detail: number;
  /** Seconds of drawing so far: the clock for everything that only decorates. */
  vt: number;
  /** The browser's clock for this frame, in milliseconds. */
  now: number;
  /** Seconds since the last frame. */
  real: number;
  /** The spectator asked for less motion: no camera shake, no flashes, no slow motion. */
  calm: boolean;
  /** The jungle's own clock in seconds, at the moment being drawn. Clouds and gusts follow it, so spectators see the same ones. */
  jungleTime: number;
  /** The tick being drawn. */
  tick: number;
  /** The creature the camera is following, or -1. */
  followId: number;
}

export interface Stage {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly u: Uniforms;
  readonly view: ViewState;
  readonly ground: Ground;
  readonly landmarks: readonly LandmarkPlace[];
  readonly noise: Noise;
  readonly heights: Heights;
  readonly bank: ModelBank;
  readonly photos: Photos | null;
}

export const MIN_DIST = 5;
export const MIN_PITCH = 0.14;
export const MAX_PITCH = 1.45;
/** From this far out an animal is a few pixels across, so it is drawn as a dot. */
export const DOTS_FROM = 150;

export function maxDist(size: number): number {
  return size * 1.5;
}
