import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFeedback } from '../../public/js/coach.js';
import { computeTempo, compareTilt, hipShiftPercent } from '../../public/js/swingMath.js';

const tempo = computeTempo({ takeaway: 0, top: 0.9, impact: 1.2 });
const FORBIDDEN = /club ?face|club path|ball flight|swing speed|clubhead speed|force|injur|guarantee|will fix|cure you/i;
const all = (fb) => JSON.stringify({ ...fb, sources: undefined });

test('failed quality → refilm advice only, no body claims', () => {
  const fb = buildFeedback({ view: 'down-the-line', qualityOk: false, qualityIssues: ['No person was detected.'], tempo });
  assert.equal(fb.kind, 'refilm'); assert.equal(fb.cue, null);
});

test('more upright near impact → overlay/camera checks first, one TPI-backed cue', () => {
  const fb = buildFeedback({ view: 'down-the-line', qualityOk: true, tempo, tilt: compareTilt([32, 33, 31], [22, 23, 24]) });
  assert.equal(fb.kind, 'tilt');
  assert.match(fb.explanations[0], /overlay/); assert.match(fb.explanations[1], /camera/);
  assert.deepEqual(fb.evidence, ['takeaway', 'impact']);
  assert.ok(fb.cue.source.url.includes('titleist.com'));
  assert.match(fb.nextCheck, /three slow half swings/);
  assert.doesNotMatch(all(fb), FORBIDDEN);
});

test('wide spread in tilt estimates withholds the tip', () => {
  const fb = buildFeedback({ view: 'down-the-line', qualityOk: true, tempo, tilt: compareTilt([30, 31, 29], [10, 25, 31]) });
  assert.equal(fb.kind, 'refilm'); assert.equal(fb.cue, null);
});

test('face-on shift asks for target side before interpreting direction', () => {
  const shift = hipShiftPercent(500, 540, 200); // 20%, screen right
  assert.equal(buildFeedback({ view: 'face-on', qualityOk: true, tempo, shift }).kind, 'ask-target');
  const away = buildFeedback({ view: 'face-on', qualityOk: true, tempo, shift, targetSide: 'left' });
  assert.match(away.measurement, /away from the target/); assert.match(away.explanations[0], /not a measure of foot pressure/);
  const toward = buildFeedback({ view: 'face-on', qualityOk: true, tempo, shift, targetSide: 'right' });
  assert.match(toward.measurement, /toward the target/);
  for (const fb of [away, toward]) assert.doesNotMatch(all(fb), FORBIDDEN);
});

test('tempo compared with a well-struck reference', () => {
  const fb = buildFeedback({ view: 'face-on', qualityOk: true, tempo, reference: { ratio: 2.2 }, shift: hipShiftPercent(500, 505, 200) });
  assert.equal(fb.kind, 'tempo'); assert.match(fb.measurement, /3\.00:1 now vs 2\.20:1/);
  const same = buildFeedback({ view: 'face-on', qualityOk: true, tempo, reference: { ratio: 3.1 }, shift: hipShiftPercent(500, 505, 200) });
  assert.equal(same.kind, 'none');
});
