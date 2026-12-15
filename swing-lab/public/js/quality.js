// Quality checks for Swing Lab. These gate whether a measurement is shown at
// all; they are not coaching judgements. Every threshold is listed here so it
// can be read, tested and changed in one place (see README "Thresholds").
import { LM, median, poseGeometry } from './swingMath.js';

export const THRESHOLDS = Object.freeze({
  minVisibility: 0.60,           // required landmarks at each mark and ≥1 nearby frame
  requiredLandmarks: [LM.NOSE, LM.L_SHOULDER, LM.R_SHOULDER, LM.L_HIP, LM.R_HIP, LM.L_ANKLE, LM.R_ANKLE],
  frameMargin: 0.0,              // normalized; landmark must lie inside [0,1]
  minBodyHeightFrac: 0.30,       // nose→ankles must cover ≥30% of frame height ("tiny subject")
  secondPersonMinHeightFrac: 0.25, // a 2nd pose this big (vs golfer) with visible core = multiple people
  handsTopMaxBelowShoulders: 0.25, // top: higher hand within 0.25 torso below shoulder line, or above
  handsMinRiseTorso: 0.5,        // top: hands rise ≥0.5 torso lengths vs takeaway
  handsImpactBelowShoulders: 0.5, // impact: higher hand ≥0.5 torso below shoulder line
  handsMinDropTorso: 0.5,        // impact: hands drop ≥0.5 torso lengths vs top
  dtlMaxShoulderRatio: 0.45,     // down-the-line: shoulder width / torso length below this
  faceOnMinShoulderRatio: 0.60,  // face-on: shoulder width / torso length above this
  minAnkleSepVsShoulder: 0.60,   // face-on: ankle separation ≥0.6 × shoulder width
  minAnkleSepFrac: 0.03,         // face-on: ankle separation ≥3% of frame width
  maxAnkleDriftFrac: 0.08,       // feet midpoint may move ≤8% of body height takeaway→impact
  maxBackgroundDiff: 12,         // mean abs grey difference (0-255) outside the golfer
  minStillDiff: 1.0,             // below this, takeaway→top frames are effectively identical
});

const T = THRESHOLDS;

/** Scales normalized landmarks to pixels using the decoded frame's width and height. */
export function toPixels(landmarks, width, height) {
  return landmarks.map((l) => ({ x: l.x * width, y: l.y * height, z: l.z, visibility: l.visibility ?? 0, nx: l.x, ny: l.y }));
}

function poseHeightNorm(lms) {
  const ys = T.requiredLandmarks.map((i) => lms[i]?.y).filter(Number.isFinite);
  return ys.length ? Math.max(...ys) - Math.min(...ys) : 0;
}

/**
 * Evaluates one decoded frame. `poses` are normalized landmark arrays from
 * PoseLandmarker (up to two). Returns the golfer pose in pixels plus issues.
 */
export function assessFrame(poses, width, height) {
  const issues = [];
  if (!poses || poses.length === 0) return { ok: false, issues: ['No person was detected.'], golfer: null };
  const ranked = [...poses].sort((a, b) => poseHeightNorm(b) - poseHeightNorm(a));
  const main = ranked[0];
  if (ranked.length > 1) {
    const other = ranked[1];
    const coreVis = median([LM.L_SHOULDER, LM.R_SHOULDER, LM.L_HIP, LM.R_HIP].map((i) => other[i]?.visibility ?? 0));
    if (coreVis >= T.minVisibility && poseHeightNorm(other) >= T.secondPersonMinHeightFrac * poseHeightNorm(main)) {
      issues.push('More than one person is clearly visible. Film with only the golfer in frame.');
    }
  }
  const low = [];
  for (const i of T.requiredLandmarks) {
    const l = main[i];
    const inFrame = l && l.x >= T.frameMargin && l.x <= 1 - T.frameMargin && l.y >= T.frameMargin && l.y <= 1 - T.frameMargin;
    if (!l || (l.visibility ?? 0) < T.minVisibility || !inFrame) low.push(LANDMARK_NAMES[i]);
  }
  if (low.length) issues.push(`Not clearly visible or out of frame: ${low.join(', ')}.`);
  const golfer = toPixels(main, width, height);
  const g = poseGeometry(golfer);
  if (g.bodyHeight < T.minBodyHeightFrac * height) {
    issues.push(`The golfer fills only ${Math.round((100 * Math.max(0, g.bodyHeight)) / height)}% of the frame height (need ≥${T.minBodyHeightFrac * 100}%). Move the camera closer.`);
  }
  return { ok: issues.length === 0, issues, golfer, geometry: g, golferIndex: poses.indexOf(main) };
}

export const LANDMARK_NAMES = {
  [LM.NOSE]: 'nose', [LM.L_SHOULDER]: 'left shoulder', [LM.R_SHOULDER]: 'right shoulder',
  [LM.L_HIP]: 'left hip', [LM.R_HIP]: 'right hip', [LM.L_ANKLE]: 'left ankle', [LM.R_ANKLE]: 'right ankle',
};

/** A mark passes if its own frame and at least one nearby frame pass. */
export function assessMark(frameAssessments) {
  const [before, center, after] = frameAssessments;
  const neighbourOk = [before, after].some((f) => f?.ok);
  const issues = [];
  if (!center?.ok) issues.push(...(center?.issues ?? ['Frame could not be read.']));
  if (!neighbourOk) issues.push('Neither nearby frame (about ±33 ms) was tracked reliably.');
  return { ok: issues.length === 0, issues: [...new Set(issues)] };
}

/** Hands should rise toward/above the shoulders at the top and come back down near impact. */
export function assessHands(gTakeaway, gTop, gImpact) {
  const issues = [];
  const torso = median([gTakeaway.torso, gTop.torso, gImpact.torso]);
  if (!(torso > 0)) return { ok: false, issues: ['Torso length could not be measured.'] };
  const topBelow = (gTop.handY - gTop.sMid.y) / torso;
  const rise = (gTakeaway.handY - gTop.handY) / torso;
  const impactBelow = (gImpact.handY - gImpact.sMid.y) / torso;
  const drop = (gImpact.handY - gTop.handY) / torso;
  if (topBelow > T.handsTopMaxBelowShoulders || rise < T.handsMinRiseTorso) {
    issues.push('At the top mark the hands are not up near the shoulders. Re-mark the top where the club changes direction, or check this is a full swing.');
  }
  if (impactBelow < T.handsImpactBelowShoulders || drop < T.handsMinDropTorso) {
    issues.push('At the impact mark the hands have not come back down. Re-mark impact at the frame closest to the ball strike.');
  }
  return { ok: issues.length === 0, issues, values: { topBelow, rise, impactBelow, drop } };
}

/** Checks the body shape at takeaway matches the selected camera view. */
export function assessView(gTakeaway, view, frameWidth) {
  const ratio = gTakeaway.shoulderWidth / gTakeaway.torso;
  const issues = [];
  let fit = 'uncertain';
  if (ratio < T.dtlMaxShoulderRatio) fit = 'down-the-line';
  else if (ratio > T.faceOnMinShoulderRatio) fit = 'face-on';
  if (fit === 'uncertain') {
    issues.push(`The camera angle is unclear (shoulder width is ${(ratio * 100).toFixed(0)}% of torso length). Film squarely from the selected view.`);
  } else if (fit !== view) {
    issues.push(`This looks like a ${fit} view, but ${view} is selected. Change the view or refilm.`);
  }
  if (view === 'face-on' && fit === 'face-on') {
    const sep = gTakeaway.ankleSeparationX;
    if (sep < T.minAnkleSepVsShoulder * gTakeaway.shoulderWidth || sep < T.minAnkleSepFrac * frameWidth) {
      issues.push('The feet are not clearly separated in the image, so stance width cannot be used as a scale.');
    }
  }
  return { ok: issues.length === 0, issues, ratio, fit };
}

/** Feet should stay put during a swing; big drift means camera movement or tracking error. */
export function assessFeetSteady(gTakeaway, gImpact) {
  const drift = Math.hypot(gImpact.aMid.x - gTakeaway.aMid.x, gImpact.aMid.y - gTakeaway.aMid.y);
  const h = gTakeaway.bodyHeight;
  const frac = h > 0 ? drift / h : Infinity;
  const ok = frac <= T.maxAnkleDriftFrac;
  return { ok, frac, issues: ok ? [] : [`The feet appear to move ${(frac * 100).toFixed(0)}% of body height between takeaway and impact. The camera may have moved, or tracking is unreliable.`] };
}

/** Mean absolute grey difference between two RGBA buffers, optionally outside a box. */
export function meanAbsGreyDiff(a, b, width, height, exclude = null, step = 4) {
  let sum = 0; let n = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      if (exclude && x >= exclude.x0 && x <= exclude.x1 && y >= exclude.y0 && y <= exclude.y1) continue;
      const i = (y * width + x) * 4;
      const ga = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2];
      const gb = 0.299 * b[i] + 0.587 * b[i + 1] + 0.114 * b[i + 2];
      sum += Math.abs(ga - gb); n++;
    }
  }
  return n ? sum / n : NaN;
}

/** Box around all golfer landmarks across marks, widened to allow for the club. */
export function golferBox(poses, width, height, pad = 0.6) {
  const xs = []; const ys = [];
  for (const p of poses) for (const l of p) { xs.push(l.x); ys.push(l.y); }
  const x0 = Math.min(...xs); const x1 = Math.max(...xs); const y0 = Math.min(...ys); const y1 = Math.max(...ys);
  const w = x1 - x0; const h = y1 - y0;
  return {
    x0: Math.max(0, x0 - pad * w), x1: Math.min(width, x1 + pad * w),
    y0: Math.max(0, y0 - pad * h), y1: Math.min(height, y1 + pad * h),
  };
}

/** Camera steadiness from background pixels and stillness from whole frames. */
export function assessPixels({ takeaway, top, impact, width, height, box }) {
  const issues = [];
  const still = meanAbsGreyDiff(takeaway, top, width, height) ;
  const stillTI = meanAbsGreyDiff(top, impact, width, height);
  if (still < T.minStillDiff && stillTI < T.minStillDiff) issues.push('The marked frames are practically identical: this looks like a still clip or the marks are on the same pose.');
  const coversAll = box && box.x0 <= 0 && box.y0 <= 0 && box.x1 >= width && box.y1 >= height;
  const bg = coversAll ? NaN : meanAbsGreyDiff(takeaway, impact, width, height, box);
  if (Number.isFinite(bg) && bg > T.maxBackgroundDiff) issues.push('The background changes between takeaway and impact. The camera may have moved, zoomed or changed exposure.');
  return { ok: issues.length === 0, issues, stillDiff: still, backgroundDiff: bg, backgroundChecked: Number.isFinite(bg) };
}
