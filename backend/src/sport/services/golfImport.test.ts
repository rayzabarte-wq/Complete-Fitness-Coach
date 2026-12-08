// Run with: npm test (tsx --test). Checks the cleaning of Claude's answer;
// no model or database needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanImport, matchClub, GolfImportError } from "./golfImport.js";

const bag = { clubs: [{ name: "7-iron", type: "IRON" }, { name: "Driver", type: "DRIVER" }, { name: "56° wedge", type: "SAND_WEDGE" }] } as any;
const noBag = { clubs: [] } as any;
const golf = (extra: any = {}) => ({ kind: "GOLF", sessionType: "GOLF_RANGE", title: "Range", drills: [{ name: "Gate", minutes: 5 }], ...extra });

// Shaped like the answer expected for a real plan: a golf hip-movement and
// sequencing document with two home workouts, a range session in timed
// blocks, a weekly schedule and swing priorities.
const hipPlan = {
  sessions: [
    {
      kind: "STRENGTH", title: "Home Workout A: Mobility, strength & stability", focusSummary: "Hip mobility and pelvic stability.", estimatedMinutes: 25, days: ["MONDAY"],
      exercises: [
        { name: "90/90 hip rotations", detail: "2 × 10 switches. Improve hip rotation. Sit with knees bent, rotate both knees side to side with control." },
        { name: "Quadruped hip extensions", detail: "2 × 12 each leg." },
        { name: "Single-leg Romanian deadlift", detail: "2 × 10 each leg." },
        { name: "Single-leg balance with upper-body rotation", detail: "2 × 8 each side." },
        { name: "Golf-posture rotational hinge", detail: "2 × 10 each direction." },
      ],
    },
    {
      kind: "STRENGTH", title: "Home Workout B: Hip clearance, power & sequencing", focusSummary: "", estimatedMinutes: 25, days: ["friday"],
      exercises: [{ name: "Wall hip-clearance drill", detail: "3 × 10." }, { name: "Resistance-band pelvic rotation", detail: "3 × 12." }, { name: "Medicine-ball rotational throws", detail: "3 × 5 each side." }, { name: "Step-and-throw drill", detail: "2 × 6 each side." }, { name: "Slow-motion downswing sequencing", detail: "3 × 5." }],
    },
    {
      kind: "GOLF", sessionType: "GOLF_RANGE", title: "Range session", focusSummary: "Downswing sequencing.", club: "7 iron", totalMinutes: 60, days: ["WEDNESDAY"],
      drills: [
        { name: "A. Warm-up & sequencing", club: null, detail: "Pause-at-the-top drill: 2 × 5 balls.", minutes: 10 },
        { name: "B. Downswing sequencing", club: null, detail: "Pump drill 3 × 5 balls; step-through 2 × 5; split-grip 2 × 5.", minutes: 20 },
        { name: "C. Hip rotation & impact", club: null, detail: "9-to-3 drill 2 × 8 balls; feet-together 1 × 8.", minutes: 15 },
        { name: "D. Normal ball striking", club: null, detail: "5 shots at 70%, then 5 at normal speed.", minutes: 10 },
        { name: "E. Video review", club: null, detail: "Film face-on and down-the-line.", minutes: 5 },
      ],
    },
  ],
  guidance: ["Pressure shift: allow pressure to move towards the lead foot as the downswing begins.", "Stop if an exercise causes pain."],
  notes: ["Progress check section kept as guidance only."],
};

test("a mixed plan: two workouts and a range session in blocks", () => {
  const r = cleanImport(hipPlan, bag);
  assert.deepEqual(r.sessions.map((s) => s.kind), ["STRENGTH", "STRENGTH", "GOLF"]);
  const [a, b, range] = r.sessions as any[];
  assert.equal(a.exercises.length, 5);
  assert.equal(a.estimatedMinutes, 25);
  assert.deepEqual(a.days, ["MONDAY"]);
  assert.deepEqual(b.days, ["FRIDAY"]); // day names are normalised
  assert.equal(range.sessionType, "GOLF_RANGE");
  assert.deepEqual(range.drills.map((d: any) => d.minutes), [10, 20, 15, 10, 5]);
  assert.equal(range.totalMinutes, 60);
  // the session-wide "7 iron" lands on every drill, matched to the bag
  assert.ok(range.drills.every((d: any) => d.club === "7-iron"));
  assert.deepEqual(range.days, ["WEDNESDAY"]);
  assert.equal(r.guidance.length, 2);
  assert.deepEqual(r.notes, ["Progress check section kept as guidance only."]);
});

test("matches clubs to the bag loosely, keeps unknown ones as written", () => {
  assert.equal(matchClub("7 iron", bag), "7-iron");
  assert.equal(matchClub("DRIVER", bag), "Driver");
  assert.equal(matchClub("56 wedge", bag), "56° wedge");
  assert.equal(matchClub("3-wood", bag), "3-wood");
  assert.equal(matchClub(null, bag), null);
});

test("a given type applies to the first golf session only; unknown types fall back to range", () => {
  const r = cleanImport({ sessions: [golf({ sessionType: "GOLF_PUTTING" }), golf({ sessionType: "GOLF_PUTTING" })] }, noBag, { type: "GOLF_SHORT_GAME" });
  assert.deepEqual(r.sessions.map((s: any) => s.sessionType), ["GOLF_SHORT_GAME", "GOLF_PUTTING"]);
  assert.equal((cleanImport({ sessions: [golf({ sessionType: "TENNIS" })] }, noBag).sessions[0] as any).sessionType, "GOLF_RANGE");
});

test("no drill times: shares the session's length out and says so", () => {
  const r = cleanImport({ sessions: [golf({ totalMinutes: 60, drills: [{ name: "A" }, { name: "B" }, { name: "C" }] })] }, noBag);
  assert.deepEqual((r.sessions[0] as any).drills.map((d: any) => d.minutes), [20, 20, 20]);
  assert.match(r.notes.join(" "), /60 minutes/);
});

test("limits match the calendar and the library", () => {
  const many = Array.from({ length: 14 }, (_, i) => ({ name: `Drill ${i + 1} ${"x".repeat(100)}`, detail: "y".repeat(600), minutes: 999 }));
  const r = cleanImport({ sessions: [golf({ drills: many }), { kind: "STRENGTH", title: "Big", exercises: Array.from({ length: 25 }, (_, i) => ({ name: `Ex ${i}` })), estimatedMinutes: 9999 }] }, noBag);
  const [g, s] = r.sessions as any[];
  assert.equal(g.drills.length, 10);
  assert.ok(g.drills.every((d: any) => d.name.length <= 80 && d.detail.length <= 400 && d.minutes === 240));
  assert.equal(s.exercises.length, 20);
  assert.equal(s.estimatedMinutes, null);
  assert.match(r.notes.join(" "), /14 drills/);
  assert.match(r.notes.join(" "), /25 exercises/);
});

test("skips empty or unknown sessions, rejects non-training documents", () => {
  const r = cleanImport({ sessions: [{ kind: "YOGA", title: "x" }, { kind: "STRENGTH", exercises: [] }, golf()] }, noBag);
  assert.equal(r.sessions.length, 1);
  assert.throws(() => cleanImport({ notTraining: "A shopping list." }, noBag), GolfImportError);
  assert.throws(() => cleanImport({ sessions: [] }, noBag), GolfImportError);
  assert.throws(() => cleanImport(null, noBag), GolfImportError);
});
