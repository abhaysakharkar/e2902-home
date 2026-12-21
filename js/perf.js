// Keeps the frame rate smooth on modest laptops (integrated graphics) by lowering the
// render resolution a step at a time when frames run slow, and raising it again when
// there is plenty of headroom. Only frames that were actually drawn back to back count.
// degrade: cheaper settings to try, in order, before the resolution drops (for example ambient
// occlusion only on still views).
// promote: a richer setting to switch on once frames run very fast (for example AO on every frame).
export function adaptiveResolution(renderer, { max, min = 0.85, onChange, degrade = [], promote = null } = {}) {
  degrade = degrade.slice();
  let top = max ?? renderer.getPixelRatio();
  let ratio = renderer.getPixelRatio();
  const times = [];
  let last = 0, calm = 0;
  return {
    get ratio() { return ratio; },
    // Call on frames that were not drawn, so the gap isn't read as a slow frame.
    skip() { last = 0; },
    // Call once per drawn frame with the rAF timestamp.
    drawn(now) {
      const dt = now - last;
      const first = !last;
      last = now;
      if (first || dt <= 0 || dt > 250) return;   // first frame after a pause, or a hidden tab
      times.push(dt);
      if (times.length < 45) return;
      const med = times.sort((a, b) => a - b)[times.length >> 1];
      times.length = 0;
      let next = ratio;
      if (med > 30 && degrade.length) { degrade.shift()(); calm = 0; return; }
      if (med < 11 && promote) { promote(); promote = null; return; }
      if (med > 30 && ratio > min) { top = ratio - 0.25; next = Math.max(min, top); calm = 0; }   // a level that ran slow isn't tried again
      else if (med < 17.5 && ratio < top && ++calm >= 4) { next = Math.min(top, ratio + 0.25); calm = 0; }
      if (next !== ratio) { ratio = next; renderer.setPixelRatio(ratio); onChange && onChange(ratio); }
    },
  };
}

// Redraws the sun's shadow map only when something that casts a shadow has moved, turned, grown,
// appeared or disappeared, or the sun itself moved. While things keep changing (walls rising, a
// piece being dragged) it redraws every other frame; the frame after they stop always gets one.
// Call check() just before rendering; `pending` says one more frame is needed to settle.
export function shadowWatcher(renderer, scene) {
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  let sig = NaN, skipped = false;
  const w = { pending: false, force() { sig = NaN; } };
  w.check = () => {
    scene.updateMatrixWorld();
    let s = 0, n = 0;
    scene.traverseVisible((o) => {
      if (o.isLight && o.castShadow) {
        const e = o.matrixWorld.elements, t = o.target ? o.target.matrixWorld.elements : e;
        s += e[12] * 1.3 + e[13] * 1.7 + e[14] * 1.9 + t[12] * 2.3 + t[14] * 2.9 + o.intensity * 0.1; n++;
      } else if (o.castShadow && (o.isMesh || o.isInstancedMesh)) {
        const e = o.matrixWorld.elements;
        n++;
        s += (e[12] * 0.71 + e[13] * 0.37 + e[14] * 0.53 + e[0] * 0.29 + e[2] * 0.61 + e[5] * 0.43) * (1 + (n % 97) * 0.013);
      }
    });
    s += n * 7.77;
    if (s !== sig) { sig = s; w.pending = true; }
    if (w.pending && !skipped) { renderer.shadowMap.needsUpdate = true; w.pending = false; skipped = true; }
    else skipped = false;
  };
  return w;
}
