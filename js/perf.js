// Keeps the frame rate smooth on modest laptops (integrated graphics) by lowering the
// render resolution a step at a time when frames run slow, and raising it again when
// there is plenty of headroom. Only frames that were actually drawn back to back count.
export function adaptiveResolution(renderer, { max, min = 0.85, onChange } = {}) {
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
      if (med > 30 && ratio > min) { top = ratio - 0.25; next = Math.max(min, top); calm = 0; }   // a level that ran slow isn't tried again
      else if (med < 17.5 && ratio < top && ++calm >= 4) { next = Math.min(top, ratio + 0.25); calm = 0; }
      if (next !== ratio) { ratio = next; renderer.setPixelRatio(ratio); onChange && onChange(ratio); }
    },
  };
}
