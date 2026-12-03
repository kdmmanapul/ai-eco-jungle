import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import type { Stage } from "./stage";

// Finishing: glow round bright things and a darker frame edge, at high detail only. Ported from assets/world-demo/sky3d.js.

const GRADE = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader:
    "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  fragmentShader:
    "uniform sampler2D tDiffuse; varying vec2 vUv; void main() { vec4 c = texture2D(tDiffuse, vUv); c.rgb *= 1.0 - 0.3 * smoothstep(0.38, 1.0, length(vUv - 0.5) * 1.3); gl_FragColor = c; }",
};

export interface Post {
  /** Draws the frame: through the finishing passes at high detail, directly otherwise. */
  render(): void;
  resize(): void;
  dispose(): void;
}

export function buildPost(stage: Stage, enabled: boolean): Post {
  const { renderer, scene, camera, view } = stage;
  let composer: EffectComposer | null = null;
  let target: THREE.WebGLRenderTarget | null = null;
  if (enabled) {
    try {
      target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
      composer = new EffectComposer(renderer, target);
      composer.addPass(new RenderPass(scene, camera));
      composer.addPass(new UnrealBloomPass(new THREE.Vector2(4, 4), 0.3, 0.55, 1.0));
      composer.addPass(new OutputPass());
      composer.addPass(new ShaderPass(GRADE));
    } catch (error) {
      console.warn("The finishing passes could not be set up; drawing without them.", error);
      composer = null;
    }
  }
  return {
    render() {
      if (composer && view.detail === 2) composer.render();
      else renderer.render(scene, camera);
    },
    resize() {
      if (!composer) return;
      // the finishing passes work on a smaller picture on very sharp screens, to spare memory
      composer.setPixelRatio(Math.min(view.dpr, 1.5));
      composer.setSize(view.width, view.height);
    },
    dispose() {
      composer?.dispose();
      target?.dispose();
    },
  };
}
