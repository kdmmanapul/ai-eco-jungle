import * as THREE from "three";

// Values every shader in the jungle reads, and the one helper that adds lines to Three.js's standard materials.

type Slot<T> = { value: T };

/** Set once a frame: the camera's by camera.ts, the light and weather by sky.ts. */
export interface Uniforms {
  time: Slot<number>;
  wind: Slot<number>;
  cam: Slot<THREE.Vector3>;
  tgt: Slot<THREE.Vector3>;
  cut: Slot<number>;
  sunDir: Slot<THREE.Vector3>;
  sunCol: Slot<THREE.Color>;
  ambCol: Slot<THREE.Color>;
  zenith: Slot<THREE.Color>;
  horizon: Slot<THREE.Color>;
  cloudCol: Slot<THREE.Color>;
  cloudTex: Slot<THREE.Texture | null>;
  cloudOff: Slot<THREE.Vector2>;
  /** Where the gust pattern has drifted to. Like the clouds it follows the jungle's clock, so spectators see the same waves in the grass. */
  gustOff: Slot<THREE.Vector2>;
  cloudAmt: Slot<number>;
  cover: Slot<number>;
  detail: Slot<THREE.Texture | null>;
  bump: Slot<THREE.Texture | null>;
  ground: Slot<THREE.Texture | null>;
  mapN: Slot<number>;
  night: Slot<number>;
  wet: Slot<number>;
  center: Slot<THREE.Vector2>;
}

export function createUniforms(mapSize: number): Uniforms {
  const white = () => ({ value: new THREE.Color(1, 1, 1) });
  const up = () => ({ value: new THREE.Vector3(0, 1, 0) });
  return {
    time: { value: 0 },
    wind: { value: 1 },
    cam: up(),
    tgt: up(),
    cut: { value: 0 },
    sunDir: up(),
    sunCol: white(),
    ambCol: white(),
    zenith: white(),
    horizon: white(),
    cloudCol: white(),
    cloudTex: { value: null },
    cloudOff: { value: new THREE.Vector2() },
    gustOff: { value: new THREE.Vector2() },
    cloudAmt: { value: 0.4 },
    cover: { value: 0.5 },
    detail: { value: null },
    bump: { value: null },
    ground: { value: null },
    mapN: { value: mapSize },
    night: { value: 0 },
    wet: { value: 0 },
    center: { value: new THREE.Vector2() },
  };
}

// Clouds are one drifting sheet of noise. The sky draws it from below; everything on the ground is shaded by it, so a
// shadow on the grass has its cloud overhead.
export const CLOUD_GLSL =
  "uniform sampler2D uCloudTex; uniform vec2 uCloudOff; uniform float uCloudAmt; uniform float uCover;\n" +
  "float cloudAt(vec2 xz) { vec2 p = xz * 0.009 + uCloudOff; float n = texture2D(uCloudTex, p).r * 0.68 + texture2D(uCloudTex, p * 0.37 + 0.31).r * 0.32; return smoothstep(uCover, uCover + 0.2, n); }\n";

export function cloudUniforms(u: Uniforms): Record<string, THREE.IUniform> {
  return { uCloudTex: u.cloudTex, uCloudOff: u.cloudOff, uCloudAmt: u.cloudAmt, uCover: u.cover };
}

/**
 * Lines to add at named places in a standard material's shader.
 *   vHead/fHead: declarations · vNormal: after the normal is read · vBody: after the position is read · vColor: after the colour is read
 *   fStart: first thing in the fragment · fColor: after the surface colour is known · fNormal: after the normal is known · fLight: after the lights are added up
 */
export interface Injection {
  uniforms?: Record<string, THREE.IUniform>;
  vHead?: string;
  vColor?: string;
  vNormal?: string;
  vBody?: string;
  fHead?: string;
  fStart?: string;
  fColor?: string;
  fNormal?: string;
  fLight?: string;
}

let injected = 0;

/**
 * Adds lines to one of Three.js's standard materials. Every material treated this way is also shaded by the clouds.
 * Each gets its own program key: Three.js would otherwise reuse one compiled shader for two materials whose added
 * lines differ, because it compares materials by their settings and not by what `onBeforeCompile` does.
 */
export function inject<M extends THREE.Material>(material: M, o: Injection, u: Uniforms): M {
  const key = `eco${++injected}`;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, cloudUniforms(u), o.uniforms ?? {});
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vWorld;\n${o.vHead ?? ""}`)
      .replace("#include <color_vertex>", `#include <color_vertex>\n${o.vColor ?? ""}`)
      .replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>\n${o.vNormal ?? ""}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n${o.vBody ?? ""}`)
      .replace(
        "#include <project_vertex>",
        "vec4 ecoW = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\n ecoW = instanceMatrix * ecoW;\n#endif\n vWorld = (modelMatrix * ecoW).xyz;\n#include <project_vertex>",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vWorld;\n${CLOUD_GLSL}${o.fHead ?? ""}`)
      .replace("#include <clipping_planes_fragment>", `#include <clipping_planes_fragment>\n${o.fStart ?? ""}`)
      .replace("#include <color_fragment>", `#include <color_fragment>\n${o.fColor ?? ""}`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${o.fNormal ?? ""}`)
      .replace(
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>\n reflectedLight.directDiffuse *= 1.0 - uCloudAmt * cloudAt(vWorld.xz);\n${o.fLight ?? ""}`,
      );
  };
  material.customProgramCacheKey = () => key;
  return material;
}

/** A colour given as 0-255 sRGB numbers, as the palette is written, optionally scaled. */
export function lin(r: number, g: number, b: number, k = 1): THREE.Color {
  return new THREE.Color().setRGB((r / 255) * k, (g / 255) * k, (b / 255) * k, THREE.SRGBColorSpace);
}
