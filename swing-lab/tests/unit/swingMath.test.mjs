import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeTempo, validateMarks, tempoSensitivity, torsoTiltDeg, compareTilt, hipShiftPercent,
  directionRelativeToTarget, median, analyseFrameIntervals, timingFlags, estimateEvents,
} from '../../public/js/swingMath.js';
import { makePose } from './helpers.mjs';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('tempo: marks 0, 0.90, 1.20 s give 3:1', () => {
  const r = computeTempo({ takeaway: 0, top: 0.9, impact: 1.2 });
  assert.equal(r.ok, true);
  close(r.backswing, 0.9); close(r.downswing, 0.3, 1e-12); close(r.ratio, 3, 1e-9);
});

test('tempo: changing one mark changes the result predictably', () => {
  close(computeTempo({ takeaway: 0, top: 0.9, impact: 1.25 }).ratio, 0.9 / 0.35);
  close(computeTempo({ takeaway: 0.1, top: 0.9, impact: 1.2 }).ratio, 0.8 / 0.3);
  const s = tempoSensitivity({ takeaway: 0, top: 0.9, impact: 1.2 }, 1 / 30);
  assert.ok(s.top.min < 3 && s.top.max > 3);
});

test('tempo: zero, reversed, missing and non-finite marks are rejected', () => {
  for (const m of [
    { takeaway: 0, top: 0, impact: 1 },        // zero backswing
    { takeaway: 0, top: 0.9, impact: 0.9 },    // zero downswing
    { takeaway: 0.9, top: 0, impact: 1.2 },    // reversed
    { takeaway: 0, top: 1.2, impact: 0.9 },    // reversed
    { takeaway: 0, top: 0.9 },                 // missing
    { takeaway: 0, top: NaN, impact: 1.2 },    // invalid
    { takeaway: -1, top: 0.9, impact: 1.2 },   // before clip
  ]) {
    const r = computeTempo(m);
    assert.equal(r.ok, false, JSON.stringify(m));
    assert.ok(r.errors.length > 0);
  }
  assert.equal(validateMarks({ takeaway: 0, top: 0.9, impact: 5 }, 2).ok, false); // past end
});

test('torso tilt: vertical torso is 0°, equal offsets are 45°', () => {
  const vertical = makePose({ L_SHOULDER: { x: 110, y: 100 }, R_SHOULDER: { x: 90, y: 100 }, L_HIP: { x: 110, y: 300 }, R_HIP: { x: 90, y: 300 } });
  close(torsoTiltDeg(vertical), 0);
  const diag = makePose({ L_SHOULDER: { x: 210, y: 100 }, R_SHOULDER: { x: 190, y: 100 }, L_HIP: { x: 110, y: 200 }, R_HIP: { x: 90, y: 200 } });
  close(torsoTiltDeg(diag), 45);
  // direction of lean does not matter (abs)
  const diag2 = makePose({ L_SHOULDER: { x: 10, y: 100 }, R_SHOULDER: { x: -10, y: 100 }, L_HIP: { x: 110, y: 200 }, R_HIP: { x: 90, y: 200 } });
  close(torsoTiltDeg(diag2), 45);
  // shoulders below hips is invalid
  const upside = makePose({ L_SHOULDER: { x: 0, y: 300 }, R_SHOULDER: { x: 0, y: 300 }, L_HIP: { x: 0, y: 100 }, R_HIP: { x: 0, y: 100 } });
  assert.ok(Number.isNaN(torsoTiltDeg(upside)));
});

test('tilt comparison uses medians and withholds when nearby estimates span > 10°', () => {
  const ok = compareTilt([30, 31, 29], [24, 25, 26]);
  assert.equal(ok.takeaway, 30); assert.equal(ok.impact, 25); assert.equal(ok.change, -5); assert.equal(ok.withhold, false);
  const bad = compareTilt([30, 31, 29], [20, 25, 31]);
  assert.equal(bad.withhold, true);
  assert.equal(compareTilt([30, 40, 35], [30, 30, 30]).withhold, false); // exactly 10 is allowed
});

test('hip shift: 20 px over 200 px stance is 10%', () => {
  const r = hipShiftPercent(500, 520, 200);
  assert.equal(r.ok, true); close(r.percent, 10); assert.equal(r.screenDirection, 'right');
  assert.equal(hipShiftPercent(500, 480, 200).screenDirection, 'left');
  assert.equal(hipShiftPercent(500, 520, 0).ok, false);
  assert.equal(directionRelativeToTarget('right', 'left'), 'away from the target');
  assert.equal(directionRelativeToTarget('right', 'right'), 'toward the target');
  assert.equal(directionRelativeToTarget('right', undefined), 'unknown');
});

test('median, frame intervals and timing flags', () => {
  assert.equal(median([3, 1, 2]), 2); assert.equal(median([4, 1, 2, 3]), 2.5);
  const even = analyseFrameIntervals(Array(30).fill(1 / 30));
  assert.equal(even.variable, false); close(even.fps, 30, 1e-6);
  const uneven = analyseFrameIntervals([...Array(15).fill(1 / 30), ...Array(15).fill(1 / 10)]);
  assert.equal(uneven.variable, true);
  assert.equal(timingFlags(computeTempo({ takeaway: 0, top: 3, impact: 4 })).length, 1);
  assert.equal(timingFlags(computeTempo({ takeaway: 0, top: 0.9, impact: 1.2 })).length, 0);
});

test('event estimates from a synthetic hand-height trace', () => {
  // address (y=600) until 0.5s, up to y=200 at 1.4s, down to y=600 at 1.7s, then up.
  const samples = [];
  for (let t = 0; t <= 2.5; t += 1 / 15) {
    let y = 600;
    if (t > 0.5 && t <= 1.4) y = 600 - 400 * ((t - 0.5) / 0.9);
    else if (t > 1.4 && t <= 1.7) y = 200 + 400 * ((t - 1.4) / 0.3);
    else if (t > 1.7) y = 600 - 300 * Math.min(1, (t - 1.7) / 0.4);
    samples.push({ t, hands: { x: 500, y }, torso: 250 });
  }
  const e = estimateEvents(samples);
  assert.equal(e.ok, true);
  assert.ok(Math.abs(e.takeaway - 0.5) < 0.1, `takeaway ${e.takeaway}`);
  assert.ok(Math.abs(e.top - 1.4) < 0.1, `top ${e.top}`);
  assert.ok(Math.abs(e.impact - 1.7) < 0.1, `impact ${e.impact}`);
  // still clip: no estimate
  const still = samples.map((s) => ({ ...s, hands: { x: 500, y: 600 } }));
  assert.equal(estimateEvents(still).ok, false);
});
