import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// The picture pipeline shared by all three pages:
//   scene (4x MSAA, HDR) → ambient occlusion (GTAO) → optional bloom → tone mapping + sRGB.
// Ambient occlusion is the soft darkening where surfaces meet: room corners, the gap under a sofa,
// the floor round a bed's legs. It is what makes furniture sit on the floor instead of floating.
// It is worked out at a reduced resolution (AO is soft anyway) to stay smooth on laptops.
export function makePost(renderer, scene, camera, opt = {}) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const aoScale = opt.aoScale ?? 0.5;
  const gtao = new GTAOPass(scene, camera, size.x * aoScale, size.y * aoScale);
  gtao.setSize = function (w, h) { GTAOPass.prototype.setSize.call(this, Math.max(2, Math.round(w * aoScale)), Math.max(2, Math.round(h * aoScale))); };
  gtao.updateGtaoMaterial({ radius: opt.aoRadius ?? 0.55, distanceExponent: 1.6, thickness: 1.2, scale: 1, samples: 12, distanceFallOff: 1, screenSpaceRadius: false });
  gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
  gtao.blendIntensity = opt.aoStrength ?? 0.85;
  // Only the flat itself gets ambient occlusion: the city, ground and sky far away would just pick up noise.
  gtao.setSceneClipBox(new THREE.Box3(new THREE.Vector3(-1.5, -0.6, -1.5), new THREE.Vector3(15.8, 3.4, 11.6)));
  composer.addPass(gtao);

  let bloom = null;
  if (opt.bloom) {
    const [strength, radius, threshold] = opt.bloom;
    bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), strength, radius, threshold);
    composer.addPass(bloom);
  }
  composer.addPass(new OutputPass());

  // Ambient occlusion modes:
  //   always: every frame (fast graphics).
  //   still:  only once the view has stopped moving, faded in over a few frames. Moving frames stay
  //           smooth on modest laptops, and every pause shows the full-quality picture.
  const strength = gtao.blendIntensity;
  let mode = opt.aoMode || 'still', still = 0, fade = 0;   // start cautious; js/perf.js promotes fast machines
  const lastView = new THREE.Matrix4(), lastProj = new THREE.Matrix4();
  return {
    composer, gtao, bloom, renderPass,
    get aoMode() { return mode; },
    setAOMode(m) { mode = m; still = 0; fade = m === 'always' ? 1 : 0; },
    // Call once per frame before render(). Returns { moving, refining }: refining means the AO is
    // fading in on a still view, so a few more frames are wanted (and they shouldn't count as slow).
    update(cam = camera) {
      const moving = !cam.matrixWorld.equals(lastView) || !cam.projectionMatrix.equals(lastProj);
      lastView.copy(cam.matrixWorld); lastProj.copy(cam.projectionMatrix);
      if (mode === 'always') { gtao.enabled = true; gtao.blendIntensity = strength; return { moving, refining: false }; }
      if (mode === 'off' || moving) { still = 0; fade = 0; gtao.enabled = false; return { moving, refining: false }; }
      if (++still < 4) { gtao.enabled = false; return { moving, refining: mode === 'still' }; }   // wait for the scroll to settle
      fade = Math.min(1, fade + 0.17);
      gtao.enabled = true; gtao.blendIntensity = strength * fade * fade * (3 - 2 * fade);
      return { moving, refining: fade < 1 };
    },
    render() { composer.render(); },
    setScene(s) { renderPass.scene = s; gtao.scene = s; },
    setAO(on) { gtao.enabled = on; },
    resize() {
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(innerWidth, innerHeight);
    },
  };
}

// The scroll page's paper, ink and page background are given as final screen colours. With the picture
// going through tone mapping at the end, those colours have to be fed in "before" tone mapping, so they
// come out exactly as drawn. This inverts three.js's ACES Filmic curve numerically.
const ACES_IN = [[0.59719, 0.35458, 0.04823], [0.07600, 0.90834, 0.01566], [0.02840, 0.13383, 0.83777]];
const ACES_OUT = [[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]];
const mul = (M, v) => M.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
const fit = (v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
function aces(lin, exposure) {
  const c = mul(ACES_IN, lin.map((x) => x * exposure / 0.6)).map(fit);
  return mul(ACES_OUT, c).map((x) => Math.min(1, Math.max(0, x)));
}
// color: a THREE.Color holding the wanted on-screen colour (sRGB). Returns a linear Color to render.
export function beforeToneMapping(color, exposure) {
  const toLin = (c) => (c < 0.04045 ? c * 0.0773993808 : Math.pow(c * 0.9478672986 + 0.0521327014, 2.4));
  const want = [color.r, color.g, color.b].map(toLin);
  let x = want.slice();
  for (let i = 0; i < 60; i++) {
    const got = aces(x, exposure);
    x = x.map((v, k) => Math.max(0, v * Math.pow((want[k] + 1e-5) / (got[k] + 1e-5), 0.8)));
  }
  return new THREE.Color().setRGB(x[0], x[1], x[2], THREE.LinearSRGBColorSpace);
}
