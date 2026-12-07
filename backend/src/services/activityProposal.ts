/**
 * Proposes a nutrition activity level from the last 7 days of logged activity.
 *
 * A PROPOSAL only: the app shows it next to the person's chosen level with a
 * "Use this level" button and never changes the setting by itself. One week
 * can be unusual (holiday, illness, a race), and some activity never reaches
 * the app (a physical job, sports with no session type), so the person
 * decides.
 *
 * How it scores the week:
 *  1. Each logged session gets a MET value (2024 Adult Compendium of Physical
 *     Activities; strength uses the same RPE rule as the Strava calorie
 *     estimate in scheduler/services/stravaPushCore.ts) and is counted as
 *     MET × hours. The week's total MET-hours sets the level.
 *  2. Average daily steps can only RAISE the level, as a floor, using the
 *     Tudor-Locke step bands: 7,500+ a day ("somewhat active") is at least
 *     Lightly active; 12,500+ ("highly active") is at least Moderately active.
 *     Steps are a floor rather than added on, because a watch counts the steps
 *     of logged runs and walks too.
 *
 * Pure functions, no database: routes/nutrition.ts loads the week and calls
 * proposeActivityLevel(). Thresholds are the app's own calibration, set so the
 * example weeks on the help page (frontend/public/nutrition-help.html) land
 * on the level they describe. Tests: activityProposal.test.ts.
 */

import type { ActivityLevel } from "./nutritionTargets.js";

export const PROPOSAL_WINDOW_DAYS = 7;

/** Session kinds the app logs, mirroring the Prisma SessionType enum. */
export type LoggedKind =
  | "STRENGTH"
  | "SWIM"
  | "GOLF_RANGE"
  | "GOLF_ROUND"
  | "GOLF_SHORT_GAME"
  | "GOLF_PUTTING"
  | "GOLF_SIMULATOR"
  | "RUN_RECOVERY"
  | "RUN_TEMPO"
  | "RUN_FARTLEK"
  | "RUN_INTERVALS"
  | "RUN_LONG_RUN"
  | "WALK_WALK"
  | "WALK_HIKE"
  | "CYCLING_EASY"
  | "CYCLING_LONG"
  | "CYCLING_HILLS"
  | "CYCLING_TURBO_EASY"
  | "CYCLING_TURBO_LONG"
  | "CYCLING_TURBO_HILLS";

/** MET values (2024 Compendium codes in comments). Strength is worked out per
 * session from RPE instead; see strengthMet(). */
export const SESSION_METS: Record<Exclude<LoggedKind, "STRENGTH">, number> = {
  RUN_RECOVERY: 7.5, // 12020 jogging, own pace
  RUN_LONG_RUN: 8.5, // 12030 running 12 min/mile
  RUN_TEMPO: 9.3, // 12050 running 10 min/mile
  RUN_FARTLEK: 9.3, // 12050
  RUN_INTERVALS: 9.3, // 12050, averaged with the recoveries
  WALK_WALK: 3.8, // 17190 walking 2.8–3.4 mph
  WALK_HIKE: 6.0, // 17080 hiking, cross country
  CYCLING_EASY: 6.8, // 01011 cycling to/from work, own pace
  CYCLING_LONG: 7.0, // 01014 cycling, general
  CYCLING_HILLS: 8.0, // 01030 cycling 12–13.9 mph, moderate effort
  CYCLING_TURBO_EASY: 5.0, // 01216 stationary, 60 W
  CYCLING_TURBO_LONG: 6.0, // 01220 stationary, 90–100 W
  CYCLING_TURBO_HILLS: 8.8, // 01305 stationary, high-intensity intervals
  SWIM: 5.8, // 18292 freestyle lengths, slow, moderate effort
  GOLF_RANGE: 3.5, // 15270 driving range
  GOLF_SHORT_GAME: 3.5, // 15270
  GOLF_PUTTING: 3.5, // 15270
  GOLF_SIMULATOR: 3.5, // 15270
  GOLF_ROUND: 4.3, // 15265 walking, carrying clubs
};

/** Weight training: 3.5 METs, plus 0.5 per RPE point above 6, up to 5.5.
 * Compendium: 3.5 mixed 8–15 reps, 5.0 squats/deadlifts, 6.0 powerlifting. */
export function strengthMet(avgRpe: number | null): number {
  if (avgRpe == null) return 3.5;
  return Math.min(5.5, Math.max(3.5, 3.5 + 0.5 * (avgRpe - 6)));
}

/** Minutes assumed when a session has no time recorded. */
export const DEFAULT_MINUTES: Record<"STRENGTH" | "OTHER" | "GOLF_ROUND_18" | "GOLF_ROUND_9", number> = {
  STRENGTH: 60,
  OTHER: 45,
  GOLF_ROUND_18: 240,
  GOLF_ROUND_9: 120,
};

/** Weekly MET-hours at which each level starts. */
export const LEVEL_THRESHOLDS: { level: ActivityLevel; minMetHours: number }[] = [
  { level: "sedentary", minMetHours: 0 },
  { level: "light", minMetHours: 3 },
  { level: "moderate", minMetHours: 12 },
  { level: "very", minMetHours: 30 },
  { level: "extra", minMetHours: 55 },
];

/** Average daily steps that set a minimum level (Tudor-Locke bands). */
export const STEP_FLOORS: { level: ActivityLevel; minAvgSteps: number }[] = [
  { level: "light", minAvgSteps: 7500 },
  { level: "moderate", minAvgSteps: 12500 },
];
/** Days of step data needed before steps count. */
export const MIN_STEP_DAYS = 4;

const ORDER: ActivityLevel[] = ["sedentary", "light", "moderate", "very", "extra"];
const higher = (a: ActivityLevel, b: ActivityLevel) => (ORDER.indexOf(a) >= ORDER.indexOf(b) ? a : b);

export interface LoggedSession {
  kind: LoggedKind;
  /** Recorded minutes, or null to use the default for the kind. */
  minutes: number | null;
  /** Strength only: average RPE of the session's sets. */
  avgRpe?: number | null;
  /** Golf rounds only: 9 or 18. */
  holes?: number | null;
}

export interface ProposalInput {
  sessions: LoggedSession[];
  /** Steps for each completed day in the window that has data (0–7 entries). */
  dailySteps: number[];
}

export interface ProposalGroup {
  group: "Strength" | "Running" | "Cycling" | "Swimming" | "Walking" | "Golf";
  sessions: number;
  minutes: number;
  metHours: number;
}

export interface ActivityProposal {
  /** null when the week has no sessions and too few days of steps. */
  level: ActivityLevel | null;
  metHours: number;
  /** Level from the sessions alone, before the steps floor. */
  levelFromSessions: ActivityLevel;
  avgSteps: number | null;
  stepDays: number;
  /** True when steps lifted the level above what the sessions gave. */
  raisedBySteps: boolean;
  groups: ProposalGroup[];
  /** Sessions whose minutes were assumed rather than recorded. */
  assumedMinutes: number;
}

const GROUP_OF = (kind: LoggedKind): ProposalGroup["group"] =>
  kind === "STRENGTH"
    ? "Strength"
    : kind.startsWith("RUN_")
      ? "Running"
      : kind.startsWith("CYCLING_")
        ? "Cycling"
        : kind === "SWIM"
          ? "Swimming"
          : kind.startsWith("WALK_")
            ? "Walking"
            : "Golf";

/** Minutes for a session: recorded if believable (5–600), otherwise the default. */
export function sessionMinutes(s: LoggedSession): { minutes: number; assumed: boolean } {
  if (s.minutes != null && s.minutes >= 5 && s.minutes <= 600) return { minutes: s.minutes, assumed: false };
  if (s.kind === "STRENGTH") return { minutes: DEFAULT_MINUTES.STRENGTH, assumed: true };
  if (s.kind === "GOLF_ROUND") return { minutes: s.holes === 9 ? DEFAULT_MINUTES.GOLF_ROUND_9 : DEFAULT_MINUTES.GOLF_ROUND_18, assumed: true };
  return { minutes: DEFAULT_MINUTES.OTHER, assumed: true };
}

export function levelForMetHours(metHours: number): ActivityLevel {
  let level: ActivityLevel = "sedentary";
  for (const t of LEVEL_THRESHOLDS) if (metHours >= t.minMetHours) level = t.level;
  return level;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

export function proposeActivityLevel(input: ProposalInput): ActivityProposal {
  const groups = new Map<ProposalGroup["group"], ProposalGroup>();
  let metHours = 0;
  let assumedMinutes = 0;
  for (const s of input.sessions) {
    // A session type added later without a MET value is skipped, not NaN.
    if (s.kind !== "STRENGTH" && SESSION_METS[s.kind] === undefined) continue;
    const { minutes, assumed } = sessionMinutes(s);
    if (assumed) assumedMinutes++;
    const met = s.kind === "STRENGTH" ? strengthMet(s.avgRpe ?? null) : SESSION_METS[s.kind];
    const mh = (met * minutes) / 60;
    metHours += mh;
    const g = GROUP_OF(s.kind);
    const cur = groups.get(g) ?? { group: g, sessions: 0, minutes: 0, metHours: 0 };
    cur.sessions++;
    cur.minutes += minutes;
    cur.metHours += mh;
    groups.set(g, cur);
  }

  const stepDays = input.dailySteps.filter((n) => Number.isFinite(n) && n >= 0);
  const avgSteps = stepDays.length ? Math.round(stepDays.reduce((a, b) => a + b, 0) / stepDays.length) : null;
  const levelFromSessions = levelForMetHours(metHours);
  let level: ActivityLevel = levelFromSessions;
  if (avgSteps !== null && stepDays.length >= MIN_STEP_DAYS) {
    for (const f of STEP_FLOORS) if (avgSteps >= f.minAvgSteps) level = higher(level, f.level);
  }
  const enoughData = input.sessions.length > 0 || stepDays.length >= MIN_STEP_DAYS;

  return {
    level: enoughData ? level : null,
    metHours: r1(metHours),
    levelFromSessions,
    avgSteps,
    stepDays: stepDays.length,
    raisedBySteps: enoughData && level !== levelFromSessions,
    groups: [...groups.values()]
      .map((g) => ({ ...g, minutes: Math.round(g.minutes), metHours: r1(g.metHours) }))
      .sort((a, b) => b.metHours - a.metHours),
    assumedMinutes,
  };
}
