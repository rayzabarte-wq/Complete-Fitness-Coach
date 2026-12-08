// Run with: npm test (tsx --test). Checks the cleaning of Claude's answer;
// no model or database needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanImport, matchClub, GolfImportError } from "./golfImport.js";

const bag = { clubs: [{ name: "7-iron", type: "IRON" }, { name: "Driver", type: "DRIVER" }, { name: "56° wedge", type: "SAND_WEDGE" }] } as any;
const noBag = { clubs: [] } as any;

test("matches clubs to the bag loosely, keeps unknown ones as written", () => {
  assert.equal(matchClub("7 iron", bag), "7-iron");
  assert.equal(matchClub("DRIVER", bag), "Driver");
  assert.equal(matchClub("56 wedge", bag), "56° wedge");
  assert.equal(matchClub("3-wood", bag), "3-wood");
  assert.equal(matchClub(null, bag), null);
  assert.equal(matchClub("  ", bag), null);
});

test("cleans a typical range session", () => {
  const r = cleanImport(
    {
      sessionType: "GOLF_RANGE",
      title: "Tuesday range – ball striking",
      focusSummary: "Strike and start line with mid irons.",
      drills: [
        { name: "Warm-up wedges", club: "56 wedge", detail: "20 half swings to the 50 yd flag", minutes: 10 },
        { name: "Gate drill", club: "7 iron", detail: "Two tees a ball-width outside the ball; 30 balls", minutes: 20 },
        { name: "Driver to a fairway", club: "driver", detail: "Pick two flags as fairway edges; 15 balls, count hits", minutes: 15 },
      ],
      notes: ["Swing thought section left out"],
    },
    bag
  );
  assert.equal(r.sessionType, "GOLF_RANGE");
  assert.equal(r.drills.length, 3);
  assert.deepEqual(r.drills.map((d) => d.club), ["56° wedge", "7-iron", "Driver"]);
  assert.equal(r.totalMinutes, 45);
  assert.deepEqual(r.notes, ["Swing thought section left out"]);
});

test("a given type wins over the document's; unknown types fall back to range", () => {
  assert.equal(cleanImport({ sessionType: "GOLF_PUTTING", drills: [{ name: "Gate", minutes: 5 }] }, noBag, { type: "GOLF_SHORT_GAME" }).sessionType, "GOLF_SHORT_GAME");
  assert.equal(cleanImport({ sessionType: "TENNIS", drills: [{ name: "Gate", minutes: 5 }] }, noBag).sessionType, "GOLF_RANGE");
});

test("no times anywhere: shares the target length out and says so", () => {
  const r = cleanImport({ drills: [{ name: "A" }, { name: "B" }, { name: "C" }] }, noBag, { targetMinutes: 60 });
  assert.deepEqual(r.drills.map((d) => d.minutes), [20, 20, 20]);
  assert.match(r.notes.join(" "), /60 minutes/);
});

test("limits match the calendar's drill rules", () => {
  const many = Array.from({ length: 14 }, (_, i) => ({ name: `Drill ${i + 1} ${"x".repeat(100)}`, detail: "y".repeat(600), minutes: 999 }));
  const r = cleanImport({ drills: many }, noBag);
  assert.equal(r.drills.length, 10);
  assert.ok(r.drills.every((d) => d.name.length <= 80 && d.detail.length <= 400 && d.minutes === 240));
  assert.match(r.notes[0], /14 drills/);
});

test("rejects non-golf documents and empty answers", () => {
  assert.throws(() => cleanImport({ notGolfPractice: "A shopping list." }, noBag), GolfImportError);
  assert.throws(() => cleanImport({ drills: [] }, noBag), GolfImportError);
  assert.throws(() => cleanImport({ drills: [{ name: "  " }] }, noBag), GolfImportError);
  assert.throws(() => cleanImport(null, noBag), GolfImportError);
});
