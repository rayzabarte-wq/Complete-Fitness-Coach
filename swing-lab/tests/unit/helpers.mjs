import { LM } from '../../public/js/swingMath.js';
// Builds a 33-landmark pixel pose from a few named points (test-only data).
export function makePose(points, visibility = 0.99) {
  const p = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility }));
  for (const [k, v] of Object.entries(points)) p[LM[k]] = { visibility, ...v };
  return p;
}
// Upright standing figure in a 1000x1000 frame (pixels). Face-on unless `dtl`.
export function standing({ dx = 0, handsY = 560, dtl = false, scale = 1 } = {}) {
  const half = dtl ? 15 : 80; const ank = dtl ? 10 : 100;
  const c = 500 + dx; const s = (y) => 100 + (y - 100) * scale;
  return makePose({
    NOSE: { x: c, y: s(150) },
    L_SHOULDER: { x: c + half, y: s(250) }, R_SHOULDER: { x: c - half, y: s(250) },
    L_HIP: { x: c + half * 0.7, y: s(500) }, R_HIP: { x: c - half * 0.7, y: s(500) },
    L_WRIST: { x: c + 10, y: s(handsY) }, R_WRIST: { x: c - 10, y: s(handsY) },
    L_ANKLE: { x: c + ank, y: s(900) }, R_ANKLE: { x: c - ank, y: s(900) },
  });
}
// Normalized version for assessFrame (divides by frame size).
export const normalize = (pose, w = 1000, h = 1000) => pose.map((l) => ({ ...l, x: l.x / w, y: l.y / h }));
