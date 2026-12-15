// Pure measurement functions for Swing Lab. No DOM, no network.
// All positions are image pixels with y increasing downward.

export const LM = Object.freeze({
  NOSE: 0, L_SHOULDER: 11, R_SHOULDER: 12, L_ELBOW: 13, R_ELBOW: 14,
  L_WRIST: 15, R_WRIST: 16, L_HIP: 23, R_HIP: 24, L_KNEE: 25, R_KNEE: 26,
  L_ANKLE: 27, R_ANKLE: 28,
});

export const MARK_KEYS = ['takeaway', 'top', 'impact'];
const EPS = 1e-6;

export function median(values) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return NaN;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

export function span(values) {
  const v = values.filter(Number.isFinite);
  if (!v.length) return NaN;
  return Math.max(...v) - Math.min(...v);
}

/** Checks the three marks are present, finite, inside the clip and in order. */
export function validateMarks(marks, duration = Infinity) {
  const errors = [];
  for (const k of MARK_KEYS) {
    const t = marks?.[k];
    if (t === null || t === undefined) errors.push(`The ${k} mark is not set.`);
    else if (!Number.isFinite(t)) errors.push(`The ${k} mark is not a valid time.`);
    else if (t < 0 || t > duration + EPS) errors.push(`The ${k} mark (${t.toFixed(3)} s) is outside the clip.`);
  }
  if (errors.length) return { ok: false, errors };
  if (!(marks.top - marks.takeaway > EPS)) errors.push('Top must come after takeaway.');
  if (!(marks.impact - marks.top > EPS)) errors.push('Impact must come after top.');
  return { ok: errors.length === 0, errors };
}

/**
 * Backswing = top - takeaway; downswing = impact - top; tempo = backswing / downswing.
 * Times are video (media) timestamps in seconds.
 */
export function computeTempo(marks) {
  const v = validateMarks(marks);
  if (!v.ok) return { ok: false, errors: v.errors };
  const backswing = marks.top - marks.takeaway;
  const downswing = marks.impact - marks.top;
  if (downswing <= EPS || backswing <= EPS) {
    return { ok: false, errors: ['An interval is zero or reversed, so tempo cannot be calculated.'] };
  }
  return { ok: true, backswing, downswing, ratio: backswing / downswing, total: marks.impact - marks.takeaway };
}

/** How much tempo moves if each mark is shifted by ±dt (one frame). */
export function tempoSensitivity(marks, dt = 1 / 30) {
  const out = {};
  for (const k of MARK_KEYS) {
    const vals = [-dt, dt].map((d) => computeTempo({ ...marks, [k]: marks[k] + d }))
      .filter((r) => r.ok).map((r) => r.ratio);
    out[k] = vals.length ? { min: Math.min(...vals), max: Math.max(...vals) } : null;
  }
  return out;
}

/** Flags clip timing that suggests slow motion, speed ramps or mis-marks. */
export function timingFlags(tempo, frameTiming) {
  const flags = [];
  if (tempo?.ok) {
    if (tempo.total > 3.0) flags.push(`Takeaway to impact lasts ${tempo.total.toFixed(2)} s of video. A full swing at real speed is usually much shorter, so this clip may be slow motion. Times here are video times, not real times.`);
    if (tempo.total < 0.5) flags.push(`Takeaway to impact lasts only ${tempo.total.toFixed(2)} s of video. Check the marks, or whether the clip was sped up.`);
  }
  if (frameTiming?.variable) flags.push('Frame timing in this file is uneven (variable frame rate or edited speed). Durations may be distorted.');
  return flags;
}

/** Summarises frame-interval samples (seconds) from requestVideoFrameCallback. */
export function analyseFrameIntervals(intervals) {
  const v = intervals.filter((d) => Number.isFinite(d) && d > 0);
  if (v.length < 5) return { ok: false, reason: 'Not enough frames sampled.' };
  const med = median(v);
  const off = v.filter((d) => Math.abs(d - med) / med > 0.25).length / v.length;
  return { ok: true, fps: 1 / med, frameDuration: med, unevenShare: off, variable: off > 0.2 };
}

export const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * Torso tilt from vertical, degrees, for down-the-line video:
 * atan2(|shoulderMidX - hipMidX|, hipMidY - shoulderMidY).
 * Returns NaN if the shoulders are not above the hips.
 */
export function torsoTiltDeg(pose) {
  const s = midpoint(pose[LM.L_SHOULDER], pose[LM.R_SHOULDER]);
  const h = midpoint(pose[LM.L_HIP], pose[LM.R_HIP]);
  const dy = h.y - s.y;
  if (!(dy > 0)) return NaN;
  return (Math.atan2(Math.abs(s.x - h.x), dy) * 180) / Math.PI;
}

export const TILT_MAX_SPAN_DEG = 10;

/** Compares tilt medians at takeaway vs near impact from nearby-frame estimates. */
export function compareTilt(takeawayEstimates, impactEstimates) {
  const a = median(takeawayEstimates);
  const b = median(impactEstimates);
  const spanA = span(takeawayEstimates);
  const spanB = span(impactEstimates);
  const reasons = [];
  if (!Number.isFinite(a) || !Number.isFinite(b)) reasons.push('Torso tilt could not be estimated at both marks.');
  if (spanA > TILT_MAX_SPAN_DEG) reasons.push(`Nearby takeaway estimates span ${spanA.toFixed(1)}°, more than ${TILT_MAX_SPAN_DEG}°.`);
  if (spanB > TILT_MAX_SPAN_DEG) reasons.push(`Nearby impact estimates span ${spanB.toFixed(1)}°, more than ${TILT_MAX_SPAN_DEG}°.`);
  return { takeaway: a, impact: b, change: b - a, spanTakeaway: spanA, spanImpact: spanB, withhold: reasons.length > 0, reasons };
}

/**
 * Face-on hip shift: horizontal hip-midpoint movement (px) from takeaway to top
 * divided by starting ankle separation (px), times 100.
 */
export function hipShiftPercent(hipXTakeaway, hipXTop, ankleSeparationPx) {
  if (![hipXTakeaway, hipXTop, ankleSeparationPx].every(Number.isFinite) || ankleSeparationPx <= 0) {
    return { ok: false, error: 'Stance width is zero or unknown, so hip shift cannot be scaled.' };
  }
  const pixels = hipXTop - hipXTakeaway;
  const percent = (pixels / ankleSeparationPx) * 100;
  const screenDirection = Math.abs(pixels) < EPS ? 'none' : pixels > 0 ? 'right' : 'left';
  return { ok: true, pixels, percent, screenDirection };
}

/** Interprets a screen direction once the user says which side the target is on. */
export function directionRelativeToTarget(screenDirection, targetSide) {
  if (targetSide !== 'left' && targetSide !== 'right') return 'unknown';
  if (screenDirection === 'none') return 'none';
  return screenDirection === targetSide ? 'toward the target' : 'away from the target';
}

/** Pixel helpers applied to a pose (array of {x,y,visibility} in pixels). */
export function poseGeometry(p) {
  const sMid = midpoint(p[LM.L_SHOULDER], p[LM.R_SHOULDER]);
  const hMid = midpoint(p[LM.L_HIP], p[LM.R_HIP]);
  const aMid = midpoint(p[LM.L_ANKLE], p[LM.R_ANKLE]);
  const torso = Math.hypot(sMid.x - hMid.x, sMid.y - hMid.y);
  const shoulderWidth = Math.hypot(p[LM.L_SHOULDER].x - p[LM.R_SHOULDER].x, p[LM.L_SHOULDER].y - p[LM.R_SHOULDER].y);
  const ankleSeparationX = Math.abs(p[LM.L_ANKLE].x - p[LM.R_ANKLE].x);
  const handY = Math.min(p[LM.L_WRIST].y, p[LM.R_WRIST].y); // higher hand (smaller y)
  const hands = midpoint(p[LM.L_WRIST], p[LM.R_WRIST]);
  const bodyHeight = aMid.y - p[LM.NOSE].y;
  return { sMid, hMid, aMid, torso, shoulderWidth, ankleSeparationX, handY, hands, bodyHeight };
}

/**
 * AI estimate of the three events from sampled hand heights. Input samples are
 * {t, hands:{x,y}, torso} in pixels, in time order, only for frames where one
 * golfer was tracked. Returns null with a reason when the pattern is unclear.
 */
export function estimateEvents(samples) {
  const s = samples.filter((x) => Number.isFinite(x?.t) && Number.isFinite(x?.hands?.y) && x.torso > 0);
  if (s.length < 8) return { ok: false, reason: 'Too few tracked frames to estimate events.' };
  const torso = median(s.map((x) => x.torso));
  const addr = { x: median(s.slice(0, 3).map((x) => x.hands.x)), y: median(s.slice(0, 3).map((x) => x.hands.y)) };
  // Top: highest hands among the first rise of at least 1 torso length that later returns low.
  let top = -1;
  for (let i = 1; i < s.length; i++) {
    if (addr.y - s[i].hands.y < torso) continue;
    // extend while hands keep rising
    let j = i;
    while (j + 1 < s.length && s[j + 1].hands.y <= s[j].hands.y) j++;
    top = j;
    break;
  }
  if (top < 0) return { ok: false, reason: 'Hands never rose clearly above address, so no backswing was found.' };
  // Impact: after top, hands return to near address height; take the lowest hands in that dip.
  let impact = -1;
  for (let i = top + 1; i < s.length; i++) {
    if (s[i].hands.y >= addr.y - 0.25 * torso) {
      let j = i;
      while (j + 1 < s.length && s[j + 1].hands.y >= s[j].hands.y) j++;
      impact = j;
      break;
    }
  }
  if (impact < 0) return { ok: false, reason: 'Hands did not come back down after the top, so impact was not found.' };
  // Takeaway: last frame before top where hands were still at address.
  let takeaway = -1;
  for (let i = top - 1; i >= 0; i--) {
    if (Math.hypot(s[i].hands.x - addr.x, s[i].hands.y - addr.y) < 0.1 * torso) { takeaway = i; break; }
  }
  if (takeaway < 0) return { ok: false, reason: 'No still address frame was found before the backswing.' };
  return { ok: true, takeaway: s[takeaway].t, top: s[top].t, impact: s[impact].t };
}
