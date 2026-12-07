// Run with: npm test (tsx --test). Pure functions, no database needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateNutritionTargets, NutritionInputError, stoneToKg, kgToStone,
  ACTIVITY_LEVELS, caloriesPerKgFor,
} from './nutritionTargets.js';

test('reproduces the 100 kg worked example exactly', () => {
  const r = calculateNutritionTargets({ bodyweight: 100 });
  assert.equal(r.calories, 2600);
  assert.equal(r.proteinG, 200);
  assert.equal(r.fatG, 87);
  assert.equal(r.fibreG, 36);
  assert.equal(r.carbsG, 254); // (2600 − 800 − 783) ÷ 4 = 1017 ÷ 4
  assert.equal(r.waterL, 3.3);
  assert.equal(r.steps.length, 6);
});

test('converts pounds to kg', () => {
  const r = calculateNutritionTargets({ bodyweight: 220.462, unit: 'lb' });
  assert.equal(r.bodyweightKg, 100);
  assert.equal(r.calories, 2600);
});

test('accepts stone + pounds, outputs stay in grams', () => {
  // 15 st 10.5 lb = 220.5 lb = 100.02 kg → rounds to 100.0 kg
  const r = calculateNutritionTargets({ unit: 'st', stone: 15, pounds: 10.5 });
  assert.equal(r.bodyweightKg, 100);
  assert.equal(r.bodyweightDisplay, '15 st 10.5 lb');
  assert.equal(r.calories, 2600);
  assert.equal(r.proteinG, 200);
  assert.equal(r.carbsG, 254);
  assert.match(r.steps[0].formula, /15 st 10.5 lb = 100 kg/);
  // pounds optional
  assert.equal(calculateNutritionTargets({ unit: 'st', stone: 11 }).bodyweightKg, 69.9);
});

test('stone conversions round-trip', () => {
  assert.equal(Math.round(stoneToKg(15, 10) * 100) / 100, 99.79);
  assert.deepEqual(kgToStone(100), { stone: 15, pounds: 10.5 });
  assert.deepEqual(kgToStone(63.5), { stone: 10, pounds: 0 });
});

test('rejects invalid stone input', () => {
  assert.throws(() => calculateNutritionTargets({ unit: 'st', stone: 12, pounds: 14 }), NutritionInputError);
  assert.throws(() => calculateNutritionTargets({ unit: 'st', stone: -1 }), NutritionInputError);
  assert.throws(() => calculateNutritionTargets({ unit: 'st', stone: 2 }), NutritionInputError); // < 30 kg
});

test('macros reconcile to calories within rounding', () => {
  for (const kg of [55, 72.5, 88, 100, 130]) {
    const r = calculateNutritionTargets({ bodyweight: kg });
    const total = r.proteinG * 4 + r.fatG * 9 + r.carbsG * 4;
    assert.ok(Math.abs(total - r.calories) <= 3, `${kg}kg: ${total} vs ${r.calories}`);
  }
});

test('goal presets and overrides apply', () => {
  assert.equal(calculateNutritionTargets({ bodyweight: 100, goal: 'fatLoss' }).calories, 2200);
  assert.equal(calculateNutritionTargets({ bodyweight: 100, goal: 'muscleGain' }).calories, 3000);
  assert.equal(calculateNutritionTargets({ bodyweight: 100, overrides: { proteinPerKg: 1.6 } }).proteinG, 160);
});

test('activity levels: 26 anchored at lightly active, others scaled', () => {
  const kcal = (activity: any, goal: any = 'standard') =>
    calculateNutritionTargets({ bodyweight: 100, activity, goal }).calories;
  assert.equal(kcal('sedentary'), 2300);
  assert.equal(kcal('light'), 2600);      // the original rule
  assert.equal(kcal('moderate'), 2900);
  assert.equal(kcal('very'), 3300);
  assert.equal(kcal('extra'), 3600);
  // default (no activity given) is lightly active
  assert.equal(calculateNutritionTargets({ bodyweight: 100 }).calories, 2600);
  // goal adjustment ±15% on top of the level
  assert.equal(kcal('very', 'fatLoss'), 2800);
  assert.equal(kcal('very', 'muscleGain'), 3800);
  assert.equal(caloriesPerKgFor('sedentary', 'fatLoss'), 20);
  assert.equal(ACTIVITY_LEVELS.moderate.multiplier, 1.55);
  // protein / water don't depend on activity
  const r = calculateNutritionTargets({ bodyweight: 100, activity: 'extra' });
  assert.equal(r.proteinG, 200);
  assert.equal(r.waterL, 3.3);
  assert.equal(r.carbsG, Math.round((3600 - 800 - 120 * 9) / 4));
  assert.throws(() => calculateNutritionTargets({ bodyweight: 100, activity: 'couch' as any }), NutritionInputError);
});

test('warns when carbs are squeezed to zero', () => {
  const r = calculateNutritionTargets({ bodyweight: 100, overrides: { caloriesPerKg: 12, proteinPerKg: 3 } });
  assert.equal(r.carbsG, 0);
  assert.ok(r.warnings.length > 0);
});

test('rejects invalid input', () => {
  assert.throws(() => calculateNutritionTargets({ bodyweight: 0 }), NutritionInputError);
  assert.throws(() => calculateNutritionTargets({ bodyweight: NaN }), NutritionInputError);
  assert.throws(() => calculateNutritionTargets({ bodyweight: 500 }), NutritionInputError);
  assert.throws(() => calculateNutritionTargets({ bodyweight: 80, overrides: { fatDivisor: 0 } }), NutritionInputError);
});
