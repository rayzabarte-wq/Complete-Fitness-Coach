// Run with: npm test (tsx --test). Pure functions, no database needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proposeActivityLevel, levelForMetHours, strengthMet, sessionMinutes, type LoggedSession } from './activityProposal.js';

const lift = (minutes: number | null = 60, avgRpe: number | null = null): LoggedSession => ({ kind: 'STRENGTH', minutes, avgRpe });

test('no sessions and too few step days gives no proposal', () => {
  const p = proposeActivityLevel({ sessions: [], dailySteps: [9000, 9000, 9000] });
  assert.equal(p.level, null);
});

test('a quiet week with steps is sedentary', () => {
  const p = proposeActivityLevel({ sessions: [], dailySteps: [4000, 5200, 6100, 4800, 5000] });
  assert.equal(p.level, 'sedentary');
  assert.equal(p.avgSteps, 5020);
});

test('thresholds', () => {
  assert.equal(levelForMetHours(2.9), 'sedentary');
  assert.equal(levelForMetHours(3), 'light');
  assert.equal(levelForMetHours(11.9), 'light');
  assert.equal(levelForMetHours(12), 'moderate');
  assert.equal(levelForMetHours(30), 'very');
  assert.equal(levelForMetHours(55), 'extra');
});

test('strength MET follows RPE, 3.5 to 5.5', () => {
  assert.equal(strengthMet(null), 3.5);
  assert.equal(strengthMet(6), 3.5);
  assert.equal(strengthMet(8), 4.5);
  assert.equal(strengthMet(10), 5.5);
});

test('help-page example weeks land on the level they describe', () => {
  // Lightly active: two gym sessions and an hour's walk
  assert.equal(proposeActivityLevel({ sessions: [lift(), lift(), { kind: 'WALK_WALK', minutes: 60 }], dailySteps: [] }).level, 'light');
  // Moderately active: 4 gym sessions + two 30-min jogs
  const mod = proposeActivityLevel({
    sessions: [lift(), lift(), lift(), lift(), { kind: 'RUN_RECOVERY', minutes: 30 }, { kind: 'RUN_RECOVERY', minutes: 30 }],
    dailySteps: [],
  });
  assert.equal(mod.level, 'moderate');
  // Moderately active: 18 holes once and two gym sessions
  assert.equal(proposeActivityLevel({ sessions: [{ kind: 'GOLF_ROUND', minutes: null, holes: 18 }, lift(), lift()], dailySteps: [] }).level, 'moderate');
  // Very active: half-marathon training, 4 runs + long run + 2 gym
  const runs: LoggedSession[] = [
    { kind: 'RUN_RECOVERY', minutes: 45 },
    { kind: 'RUN_TEMPO', minutes: 50 },
    { kind: 'RUN_INTERVALS', minutes: 55 },
    { kind: 'RUN_RECOVERY', minutes: 40 },
    { kind: 'RUN_LONG_RUN', minutes: 110 },
  ];
  assert.equal(proposeActivityLevel({ sessions: [...runs, lift(60, 8), lift(60, 8)], dailySteps: [] }).level, 'very');
  // Extremely active: 12 hours of triathlon training
  const tri: LoggedSession[] = [
    ...Array(4).fill({ kind: 'SWIM', minutes: 60 }),
    ...Array(4).fill({ kind: 'CYCLING_LONG', minutes: 75 }),
    ...Array(4).fill({ kind: 'RUN_TEMPO', minutes: 45 }),
    ...Array(2).fill({ kind: 'CYCLING_TURBO_HILLS', minutes: 60 }),
  ];
  assert.equal(proposeActivityLevel({ sessions: tri, dailySteps: [] }).level, 'extra');
});

test('steps act as a floor, never adding on top', () => {
  const p = proposeActivityLevel({ sessions: [lift()], dailySteps: [8000, 8200, 7900, 7600, 8100] });
  assert.equal(p.levelFromSessions, 'light');
  assert.equal(p.level, 'light');
  assert.equal(p.raisedBySteps, false);
  const q = proposeActivityLevel({ sessions: [], dailySteps: [13000, 14000, 12800, 13500] });
  assert.equal(q.level, 'moderate');
  assert.equal(q.raisedBySteps, true);
  // steps never lift beyond moderate
  const r = proposeActivityLevel({ sessions: [], dailySteps: Array(7).fill(25000) });
  assert.equal(r.level, 'moderate');
  // fewer than 4 step days don't count
  const s = proposeActivityLevel({ sessions: [lift(30)], dailySteps: [15000, 15000, 15000] });
  assert.equal(s.level, 'sedentary');
});

test('missing or silly minutes fall back to defaults and are counted', () => {
  assert.deepEqual(sessionMinutes(lift(null)), { minutes: 60, assumed: true });
  assert.deepEqual(sessionMinutes(lift(2)), { minutes: 60, assumed: true });
  assert.deepEqual(sessionMinutes({ kind: 'GOLF_ROUND', minutes: null, holes: 9 }), { minutes: 120, assumed: true });
  assert.deepEqual(sessionMinutes({ kind: 'SWIM', minutes: null }), { minutes: 45, assumed: true });
  const p = proposeActivityLevel({ sessions: [lift(null), { kind: 'SWIM', minutes: 40 }], dailySteps: [] });
  assert.equal(p.assumedMinutes, 1);
  assert.deepEqual(p.groups.map((g) => g.group), ['Swimming', 'Strength']); // sorted by MET-hours: 3.9 vs 3.5
});
