import { Router } from "express";
import { z } from "zod";
import { NutritionActivity, NutritionGoal as NutritionGoalSetting, NutritionSource } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { AuthedRequest } from "../lib/requireAuth.js";
import { addDays, dateToDayKey, dayKeyToDate, isDayKey, parseDateParam } from "../lib/dates.js";
import { CONSENT_REQUIRED_MESSAGE, hasConsent } from "../services/consent.js";
import {
  ACTIVITY_LEVELS,
  calculateNutritionTargets,
  caloriesPerKgFor,
  NutritionInputError,
  type ActivityLevel,
  type NutritionGoal as CalcGoal,
} from "../services/nutritionTargets.js";

// Daily calories and macros: a passive daily log, normally imported from
// Apple Health by an iPhone Shortcut (MyFitnessPal and similar apps write
// their totals there; see routes/ingest.ts), with manual entry as a fallback.
// Plus daily targets to compare the log against (GET /nutrition/targets).

export const nutritionRouter = Router();

// A number that may arrive as text ("2,134.5" from a Shortcut) or be blank.
const amount = (max: number) =>
  z.preprocess(
    (v) => (v === "" || v === null ? undefined : typeof v === "string" ? v.replace(/,/g, "").trim() : v),
    z.coerce.number().min(0).max(max).optional()
  );

export const nutritionDaySchema = z
  .object({
    date: z.string().refine(isDayKey, "date must be YYYY-MM-DD"),
    calories: amount(20000),
    proteinG: amount(2000),
    carbsG: amount(5000),
    fatG: amount(2000),
  })
  .refine((d) => [d.calories, d.proteinG, d.carbsG, d.fatG].some((v) => v !== undefined), "Send at least one of calories, proteinG, carbsG, fatG");

type NutritionDayInput = z.infer<typeof nutritionDaySchema>;

/** Saves each day. Only the fields sent are changed, so a day that arrives
 * with just calories doesn't wipe protein already logged for it. */
export async function saveNutritionDays(userId: string, source: NutritionSource, days: NutritionDayInput[]) {
  for (const d of days) {
    const date = dayKeyToDate(d.date);
    const values = {
      ...(d.calories !== undefined ? { calories: Math.round(d.calories) } : {}),
      ...(d.proteinG !== undefined ? { proteinG: Math.round(d.proteinG * 10) / 10 } : {}),
      ...(d.carbsG !== undefined ? { carbsG: Math.round(d.carbsG * 10) / 10 } : {}),
      ...(d.fatG !== undefined ? { fatG: Math.round(d.fatG * 10) / 10 } : {}),
    };
    await prisma.nutritionDay.upsert({
      where: { userId_date: { userId, date } },
      update: { ...values, source },
      create: { userId, date, ...values, source },
    });
  }
  return { saved: days.length };
}

const mean = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);

// GET /nutrition?from=YYYY-MM-DD&to=YYYY-MM-DD (to exclusive) - the days in
// range, with the period's average for each figure over the days that have it.
nutritionRouter.get("/", async (req: AuthedRequest, res) => {
  const to = parseDateParam(req.query.to) ?? addDays(dayKeyToDate(dateToDayKey(new Date())), 1);
  const from = parseDateParam(req.query.from) ?? addDays(to, -30);
  const rows = await prisma.nutritionDay.findMany({ where: { userId: req.userId, date: { gte: from, lt: to } }, orderBy: { date: "asc" } });
  const pick = (f: "calories" | "proteinG" | "carbsG" | "fatG") => rows.map((r) => r[f]).filter((v): v is number => v !== null);
  const avgCalories = mean(pick("calories"));
  res.json({
    days: rows.map((r) => ({
      date: dateToDayKey(r.date),
      calories: r.calories,
      proteinG: r.proteinG,
      carbsG: r.carbsG,
      fatG: r.fatG,
      source: r.source,
    })),
    daysWithData: rows.length,
    average: {
      calories: avgCalories === null ? null : Math.round(avgCalories),
      proteinG: mean(pick("proteinG")),
      carbsG: mean(pick("carbsG")),
      fatG: mean(pick("fatG")),
    },
  });
});

// --- Daily targets ----------------------------------------------------------
// What to aim for each day, from bodyweight × an activity level, adjusted for
// the goal (see services/nutritionTargets.ts for the method and
// frontend/public/nutrition-help.html for the evidence). The person's activity
// level and goal are saved on their account; the targets are worked out on
// request from their latest weigh-in, so they follow the scale automatically.

const ACTIVITY_TO_CALC: Record<NutritionActivity, ActivityLevel> = {
  SEDENTARY: "sedentary",
  LIGHT: "light",
  MODERATE: "moderate",
  VERY: "very",
  EXTRA: "extra",
};
const GOAL_TO_CALC: Record<NutritionGoalSetting, CalcGoal> = {
  FAT_LOSS: "fatLoss",
  STANDARD: "standard",
  MUSCLE_GAIN: "muscleGain",
};
const activitySchema = z.enum(["SEDENTARY", "LIGHT", "MODERATE", "VERY", "EXTRA"]);
const goalSchema = z.enum(["FAT_LOSS", "STANDARD", "MUSCLE_GAIN"]);

// The five levels for the picker, each with its kcal/kg for every goal.
const LEVELS = activitySchema.options.map((id) => {
  const info = ACTIVITY_LEVELS[ACTIVITY_TO_CALC[id]];
  return {
    id,
    label: info.label,
    summary: info.summary,
    multiplier: info.multiplier,
    kcalPerKg: Object.fromEntries(goalSchema.options.map((g) => [g, caloriesPerKgFor(ACTIVITY_TO_CALC[id], GOAL_TO_CALC[g])])) as Record<NutritionGoalSetting, number>,
  };
});

const targetsQuery = z.object({
  activity: activitySchema.optional(),
  goal: goalSchema.optional(),
  // Lets someone with no weigh-in yet (or who wants a what-if) see targets.
  weightKg: z.coerce.number().min(30).max(300).optional(),
});

// GET /nutrition/targets?activity=&goal=&weightKg= - today's targets. Uses the
// saved activity level and goal, and the latest weigh-in, unless the query
// overrides them (for previewing a change before saving it). If there's no
// weight to work from, targets is null and the app asks for one.
nutritionRouter.get("/targets", async (req: AuthedRequest, res) => {
  const q = targetsQuery.safeParse(req.query);
  if (!q.success) return res.status(400).json({ error: q.error.flatten() });
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId }, select: { nutritionActivity: true, nutritionGoal: true } });
  const activity = q.data.activity ?? user.nutritionActivity;
  const goal = q.data.goal ?? user.nutritionGoal;

  let weight: { kg: number; measuredAt: string | null; source: "LATEST_WEIGH_IN" | "ENTERED" } | null = null;
  if (q.data.weightKg !== undefined) {
    weight = { kg: q.data.weightKg, measuredAt: null, source: "ENTERED" };
  } else {
    const latest = await prisma.bodyMeasurement.findFirst({
      where: { userId: req.userId, weightKg: { not: null } },
      orderBy: { measuredAt: "desc" },
      select: { weightKg: true, measuredAt: true },
    });
    if (latest?.weightKg != null) weight = { kg: latest.weightKg, measuredAt: latest.measuredAt.toISOString(), source: "LATEST_WEIGH_IN" };
  }

  let targets = null;
  if (weight) {
    try {
      targets = calculateNutritionTargets({ bodyweight: weight.kg, activity: ACTIVITY_TO_CALC[activity], goal: GOAL_TO_CALC[goal] });
    } catch (err) {
      if (err instanceof NutritionInputError) return res.status(400).json({ error: err.message });
      throw err;
    }
  }
  res.json({
    settings: { activity, goal },
    saved: { activity: user.nutritionActivity, goal: user.nutritionGoal },
    weight,
    targets: targets && {
      calories: targets.calories,
      proteinG: targets.proteinG,
      carbsG: targets.carbsG,
      fatG: targets.fatG,
      fibreG: targets.fibreG,
      waterL: targets.waterL,
      caloriesPerKg: targets.factors.caloriesPerKg,
      split: targets.split,
      steps: targets.steps,
      warnings: targets.warnings,
    },
    levels: LEVELS,
  });
});

// PUT /nutrition/targets/settings { activity?, goal? } - save the activity
// level and/or goal. A training setting rather than body data, so no consent
// check (like trainingDaysPerWeek).
nutritionRouter.put("/targets/settings", async (req: AuthedRequest, res) => {
  const parsed = z
    .object({ activity: activitySchema.optional(), goal: goalSchema.optional() })
    .refine((d) => d.activity !== undefined || d.goal !== undefined, "Send activity and/or goal")
    .safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const user = await prisma.user.update({
    where: { id: req.userId },
    data: {
      ...(parsed.data.activity ? { nutritionActivity: parsed.data.activity } : {}),
      ...(parsed.data.goal ? { nutritionGoal: parsed.data.goal } : {}),
    },
    select: { nutritionActivity: true, nutritionGoal: true },
  });
  res.json({ activity: user.nutritionActivity, goal: user.nutritionGoal });
});

// PUT /nutrition/:date - set one day's figures by hand.
nutritionRouter.put("/:date", async (req: AuthedRequest, res) => {
  if (!(await hasConsent(req.userId!, "BODY_DATA"))) {
    return res.status(403).json({ error: CONSENT_REQUIRED_MESSAGE.BODY_DATA });
  }
  const parsed = nutritionDaySchema.safeParse({ ...(req.body ?? {}), date: req.params.date });
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  await saveNutritionDays(req.userId!, "MANUAL", [parsed.data]);
  res.status(204).send();
});
