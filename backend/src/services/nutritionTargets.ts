/**
 * Complete Fitness Coach — Nutrition target calculator
 *
 * Implements the 6-step bodyweight method:
 *   1) Calories = bodyweight (kg) × calorie factor   (26 at "lightly active";
 *                 scaled by activity level, then ±15% for the goal)
 *   2) Protein  = bodyweight (kg) × protein factor   (default 2 g/kg)
 *   3) Fat      = calories ÷ fat divisor             (default 30  → ~30% of kcal)
 *   4) Fibre    = calories × fibre factor            (default 0.014 → 14 g per 1,000 kcal)
 *   5) Carbs    = (calories − protein×4 − fat×9) ÷ 4 (whatever energy is left)
 *   6) Water    = bodyweight (kg) ÷ water divisor    (default 30 → litres)
 *
 * Pure, dependency-free and framework-agnostic: no database or Express, so it
 * can be reused as-is by a future React Native build. Served to the app by
 * GET /nutrition/targets (routes/nutrition.ts), which supplies the person's
 * latest weighed-in bodyweight and their saved activity level and goal.
 *
 * The evidence behind each step, the alternatives and how much they change
 * the numbers are written up for users in frontend/public/nutrition-help.html
 * (linked from Log > Nutrition). Tests: nutritionTargets.test.ts (npm test).
 */

export type WeightUnit = 'kg' | 'lb' | 'st';

/** Preset multipliers. "standard" reproduces the original method exactly. */
export type NutritionGoal = 'fatLoss' | 'standard' | 'muscleGain';

export interface NutritionFactors {
  /** kcal per kg bodyweight */
  caloriesPerKg: number;
  /** grams of protein per kg bodyweight */
  proteinPerKg: number;
  /** calories ÷ this = grams fat (30 ≈ 30% of calories from fat) */
  fatDivisor: number;
  /** grams of fibre per kcal (0.014 = 14 g / 1,000 kcal) */
  fibrePerKcal: number;
  /** bodyweight (kg) ÷ this = litres of water */
  waterDivisor: number;
}

export const GOAL_PRESETS: Record<NutritionGoal, NutritionFactors> = {
  fatLoss:    { caloriesPerKg: 22, proteinPerKg: 2.2, fatDivisor: 30, fibrePerKcal: 0.014, waterDivisor: 30 },
  standard:   { caloriesPerKg: 26, proteinPerKg: 2.0, fatDivisor: 30, fibrePerKcal: 0.014, waterDivisor: 30 },
  muscleGain: { caloriesPerKg: 30, proteinPerKg: 2.0, fatDivisor: 30, fibrePerKcal: 0.014, waterDivisor: 30 },
};

/* ------------------------------------------------------------------ */
/* Activity levels                                                     */
/* ------------------------------------------------------------------ */

export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'very' | 'extra';

export interface ActivityLevelInfo {
  label: string;
  /** Conventional activity multiplier applied to resting metabolic rate. */
  multiplier: number;
  /** Maintenance kcal per kg bodyweight at this level ("Standard" goal). */
  kcalPerKg: number;
  /** One-line description for pickers. */
  summary: string;
}

/**
 * The original rule (26 kcal/kg) matches the "lightly active" multiplier
 * (×1.375) when checked against the Mifflin–St Jeor equation, so 26 is the
 * anchor and every other level is scaled in proportion:
 *     kcalPerKg = round(26 × multiplier ÷ 1.375)
 */
export const ANCHOR_KCAL_PER_KG = 26;
export const ANCHOR_MULTIPLIER = 1.375;

const level = (label: string, multiplier: number, summary: string): ActivityLevelInfo => ({
  label, multiplier, summary,
  kcalPerKg: Math.round((ANCHOR_KCAL_PER_KG * multiplier) / ANCHOR_MULTIPLIER),
});

export const ACTIVITY_LEVELS: Record<ActivityLevel, ActivityLevelInfo> = {
  sedentary: level('Sedentary',        1.2,   'Desk-based day, little or no planned exercise'),
  light:     level('Lightly active',   1.375, 'Exercise 1–3 days a week, or on your feet at work'),
  moderate:  level('Moderately active',1.55,  'Exercise 3–5 days a week at a decent effort'),
  very:      level('Very active',      1.725, 'Hard training 6–7 days a week'),
  extra:     level('Extremely active', 1.9,   'Training twice a day, or a physical job plus daily training'),
};
// → sedentary 23, light 26, moderate 29, very 33, extra 36 kcal/kg

/** Calorie adjustment applied on top of the activity level. */
export const GOAL_CALORIE_ADJUSTMENT: Record<NutritionGoal, number> = {
  fatLoss: 0.85,     // ~15% below maintenance
  standard: 1,
  muscleGain: 1.15,  // ~15% above maintenance
};

/** kcal per kg for an activity level + goal, rounded to a whole number. */
export function caloriesPerKgFor(activity: ActivityLevel = 'light', goal: NutritionGoal = 'standard'): number {
  return Math.round(ACTIVITY_LEVELS[activity].kcalPerKg * GOAL_CALORIE_ADJUSTMENT[goal]);
}

export const KCAL_PER_GRAM = { protein: 4, carbs: 4, fat: 9 } as const;

/** Exact international definitions. */
export const KG_PER_LB = 0.45359237;
export const LB_PER_STONE = 14;

/**
 * Bodyweight in any of three forms. All OUTPUTS are always metric
 * (kcal, grams, litres) whichever input unit is used.
 *   { bodyweight: 100 }                       kg (default)
 *   { bodyweight: 220.5, unit: 'lb' }         pounds
 *   { unit: 'st', stone: 15, pounds: 10 }     stone + pounds (UK)
 */
export type BodyweightInput =
  | { unit?: 'kg' | 'lb'; bodyweight: number }
  | { unit: 'st'; stone: number; pounds?: number };

export type NutritionInput = BodyweightInput & {
  goal?: NutritionGoal;           // default 'standard'
  activity?: ActivityLevel;       // default 'light' (= the original 26 kcal/kg)
  /** Override any individual factor (e.g. a coach-tuned calorie factor). */
  overrides?: Partial<NutritionFactors>;
};

/** One line of the worked "breakdown", matching the sticky-note steps. */
export interface CalculationStep {
  step: number;
  label: string;
  formula: string;
  result: string;
}

export interface NutritionTargets {
  bodyweightKg: number;
  /** The weight as the user entered it, e.g. "15 st 10 lb" or "220 lb". */
  bodyweightDisplay: string;
  goal: NutritionGoal;
  activity: ActivityLevel;
  factors: NutritionFactors;
  calories: number;   // kcal
  proteinG: number;
  fatG: number;
  carbsG: number;
  fibreG: number;
  waterL: number;
  /** % of calories from each macro (rounded, sums to ~100) */
  split: { proteinPct: number; fatPct: number; carbsPct: number };
  steps: CalculationStep[];
  warnings: string[];
}

export class NutritionInputError extends Error {}

const round = (n: number, dp = 0) => {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
};

export function stoneToKg(stone: number, pounds = 0): number {
  return (stone * LB_PER_STONE + pounds) * KG_PER_LB;
}

export function toKg(weight: number, unit: 'kg' | 'lb' = 'kg'): number {
  return unit === 'lb' ? weight * KG_PER_LB : weight;
}

/** Convert kg to whole stone + pounds (1 dp), e.g. 100 → { stone: 15, pounds: 10.5 }. */
export function kgToStone(kg: number): { stone: number; pounds: number } {
  const totalLb = kg / KG_PER_LB;
  let stone = Math.floor(totalLb / LB_PER_STONE);
  let pounds = round(totalLb - stone * LB_PER_STONE, 1);
  if (pounds >= LB_PER_STONE) { stone += 1; pounds = 0; }
  return { stone, pounds };
}

/** Validates any bodyweight input and returns kg plus a display label. */
export function resolveBodyweight(input: BodyweightInput): { kg: number; display: string } {
  let kg: number;
  let display: string;
  if (input.unit === 'st') {
    const { stone, pounds = 0 } = input;
    if (!Number.isFinite(stone) || stone < 0 || !Number.isFinite(pounds) || pounds < 0) {
      throw new NutritionInputError('Stone and pounds must be zero or more.');
    }
    if (pounds >= LB_PER_STONE) {
      throw new NutritionInputError('Pounds must be under 14 (14 lb = 1 stone).');
    }
    kg = stoneToKg(stone, pounds);
    display = `${stone} st ${pounds} lb`;
  } else {
    const { bodyweight, unit = 'kg' } = input;
    if (!Number.isFinite(bodyweight) || bodyweight <= 0) {
      throw new NutritionInputError('Bodyweight must be a positive number.');
    }
    kg = toKg(bodyweight, unit);
    display = `${bodyweight} ${unit}`;
  }
  if (kg < 30 || kg > 300) {
    throw new NutritionInputError('Bodyweight must be between 30 kg and 300 kg (4 st 10 lb – 47 st 3 lb).');
  }
  return { kg, display };
}

export function calculateNutritionTargets(input: NutritionInput): NutritionTargets {
  const { goal = 'standard', activity = 'light', overrides = {} } = input;
  if (!(activity in ACTIVITY_LEVELS)) throw new NutritionInputError(`Unknown activity level "${activity}".`);
  if (!(goal in GOAL_PRESETS)) throw new NutritionInputError(`Unknown goal "${goal}".`);
  const { kg, display } = resolveBodyweight(input);

  const factors: NutritionFactors = {
    ...GOAL_PRESETS[goal],
    caloriesPerKg: caloriesPerKgFor(activity, goal),
    ...overrides,
  };
  for (const [k, v] of Object.entries(factors)) {
    if (!Number.isFinite(v) || v <= 0) throw new NutritionInputError(`Factor "${k}" must be positive.`);
  }

  const kgR = round(kg, 1);

  // Each step uses the ROUNDED result of the previous one, exactly as the
  // method is worked by hand, so the numbers always reconcile on screen.
  const calories = round(kgR * factors.caloriesPerKg);
  const proteinG = round(kgR * factors.proteinPerKg);
  const fatG = round(calories / factors.fatDivisor);
  const fibreG = round(calories * factors.fibrePerKcal);

  const proteinKcal = proteinG * KCAL_PER_GRAM.protein;
  const fatKcal = fatG * KCAL_PER_GRAM.fat;
  const carbKcal = calories - proteinKcal - fatKcal;
  const carbsG = Math.max(0, round(carbKcal / KCAL_PER_GRAM.carbs));

  const waterL = round(kgR / factors.waterDivisor, 1);

  const warnings: string[] = [];
  if (carbKcal <= 0) {
    warnings.push('Protein and fat use up all the calories, so carbs come out at zero. Raise the calorie factor or lower protein/fat.');
  }
  if (calories < 1500) {
    warnings.push('Calorie target is below 1,500 kcal. Low targets like this are best set with a doctor or dietitian.');
  }

  const pct = (k: number) => (calories > 0 ? round((k / calories) * 100) : 0);

  const conv = input.unit === 'st' || input.unit === 'lb' ? `${display} = ${kgR} kg → ` : '';
  const steps: CalculationStep[] = [
    {
      step: 1, label: `Calories (${ACTIVITY_LEVELS[activity].label.toLowerCase()})`,
      formula: `${conv}${kgR} kg × ${factors.caloriesPerKg}`, result: `${calories} kcal`,
    },
    { step: 2, label: 'Protein',  formula: `${kgR} kg × ${factors.proteinPerKg}`, result: `${proteinG} g` },
    { step: 3, label: 'Fat',      formula: `${calories} kcal ÷ ${factors.fatDivisor}`, result: `${fatG} g` },
    { step: 4, label: 'Fibre',    formula: `${calories} kcal × ${factors.fibrePerKcal}`, result: `${fibreG} g` },
    {
      step: 5, label: 'Carbs',
      formula: `(${calories} − ${proteinG}×4 − ${fatG}×9) ÷ 4 = ${round(carbKcal)} ÷ 4`,
      result: `${carbsG} g`,
    },
    { step: 6, label: 'Water',    formula: `${kgR} kg ÷ ${factors.waterDivisor}`, result: `${waterL} L+` },
  ];

  return {
    bodyweightKg: kgR,
    bodyweightDisplay: display,
    goal,
    activity,
    factors,
    calories,
    proteinG,
    fatG,
    carbsG,
    fibreG,
    waterL,
    split: { proteinPct: pct(proteinKcal), fatPct: pct(fatKcal), carbsPct: pct(Math.max(0, carbKcal)) },
    steps,
    warnings,
  };
}
