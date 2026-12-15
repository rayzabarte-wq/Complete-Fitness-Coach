import test from 'node:test';
import assert from 'node:assert/strict';
import { assessFrame, assessMark, assessHands, assessView, assessFeetSteady, assessPixels, meanAbsGreyDiff, golferBox, THRESHOLDS } from '../../public/js/quality.js';
import { poseGeometry } from '../../public/js/swingMath.js';
import { standing, normalize } from './helpers.mjs';

test('a clear single golfer passes', () => {
  const r = assessFrame([normalize(standing())], 1000, 1000);
  assert.equal(r.ok, true, r.issues.join(' '));
  assert.equal(r.golfer[0].x, 500); // converted back to pixels with width/height
});

test('normalized → pixel conversion uses the right width and height', () => {
  const pose = normalize(standing(), 1000, 1000);
  const r = assessFrame([pose], 1920, 1080);
  assert.equal(r.golfer[0].x, 0.5 * 1920);
  assert.equal(r.golfer[0].y, 0.15 * 1080);
});

test('no person, low confidence, out of frame, tiny subject and two people are rejected', () => {
  assert.equal(assessFrame([], 1000, 1000).ok, false);
  const low = normalize(standing()).map((l) => ({ ...l, visibility: 0.59 }));
  assert.match(assessFrame([low], 1000, 1000).issues.join(' '), /Not clearly visible/);
  const atEdge = normalize(standing()); atEdge[27] = { ...atEdge[27], y: 1.02 };
  assert.match(assessFrame([atEdge], 1000, 1000).issues.join(' '), /left ankle/);
  const tiny = normalize(standing({ scale: 0.3 }));
  assert.match(assessFrame([tiny], 1000, 1000).issues.join(' '), /fills only/);
  const two = [normalize(standing({ dx: -250 })), normalize(standing({ dx: 250 }))];
  assert.match(assessFrame(two, 1000, 1000).issues.join(' '), /More than one person/);
  // a faint second detection does not count as a second person
  const faint = normalize(standing({ dx: 250 })).map((l) => ({ ...l, visibility: 0.2 }));
  assert.equal(assessFrame([normalize(standing()), faint], 1000, 1000).ok, true);
});

test('visibility threshold is exactly 0.60', () => {
  const at = normalize(standing()).map((l) => ({ ...l, visibility: 0.6 }));
  assert.equal(assessFrame([at], 1000, 1000).ok, true);
  assert.equal(THRESHOLDS.minVisibility, 0.6);
});

test('a mark needs its own frame and at least one nearby frame', () => {
  const good = { ok: true, issues: [] }; const bad = { ok: false, issues: ['x'] };
  assert.equal(assessMark([bad, good, good]).ok, true);
  assert.equal(assessMark([bad, good, bad]).ok, false);
  assert.equal(assessMark([good, bad, good]).ok, false);
});

test('hands must rise at the top and come back down at impact (still clip fails)', () => {
  const g = (handsY) => poseGeometry(standing({ handsY }));
  assert.equal(assessHands(g(560), g(200), g(560)).ok, true);
  const still = assessHands(g(560), g(560), g(560));
  assert.equal(still.ok, false); assert.equal(still.issues.length, 2);
  assert.equal(assessHands(g(560), g(200), g(220)).ok, false); // never came down
});

test('camera view must match selection; face-on needs separated feet', () => {
  const faceOn = poseGeometry(standing());
  const dtl = poseGeometry(standing({ dtl: true }));
  assert.equal(assessView(faceOn, 'face-on', 1000).ok, true);
  assert.equal(assessView(dtl, 'down-the-line', 1000).ok, true);
  assert.match(assessView(dtl, 'face-on', 1000).issues.join(' '), /looks like a down-the-line/);
  assert.match(assessView(faceOn, 'down-the-line', 1000).issues.join(' '), /looks like a face-on/);
  const narrow = standing(); narrow[27].x = 505; narrow[28].x = 495;
  assert.match(assessView(poseGeometry(narrow), 'face-on', 1000).issues.join(' '), /feet are not clearly separated/);
});

test('feet drift flags camera movement', () => {
  assert.equal(assessFeetSteady(poseGeometry(standing()), poseGeometry(standing({ dx: 20 }))).ok, true);
  assert.equal(assessFeetSteady(poseGeometry(standing()), poseGeometry(standing({ dx: 120 }))).ok, false);
});

test('pixel checks: identical frames = still clip; background change = camera moved', () => {
  const w = 40; const h = 40;
  const fill = (v) => new Uint8ClampedArray(w * h * 4).fill(v);
  const a = fill(100);
  assert.equal(meanAbsGreyDiff(a, fill(110), w, h, null, 1).toFixed(3), '10.000');
  const still = assessPixels({ takeaway: a, top: a, impact: a, width: w, height: h, box: { x0: 10, x1: 30, y0: 10, y1: 30 } });
  assert.match(still.issues.join(' '), /still clip/);
  const moved = assessPixels({ takeaway: a, top: fill(150), impact: fill(150), width: w, height: h, box: { x0: 10, x1: 30, y0: 10, y1: 30 } });
  assert.match(moved.issues.join(' '), /camera may have moved/);
  const box = golferBox([[{ x: 10, y: 10 }, { x: 20, y: 30 }]], 40, 40, 0.5);
  assert.deepEqual(box, { x0: 5, x1: 25, y0: 0, y1: 40 });
});
