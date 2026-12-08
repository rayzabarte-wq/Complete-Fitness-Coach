import { Router } from "express";
import { z } from "zod";
import { generateGolfSessionPlan, GolfSessionType } from "../services/golfPlanner.js";
import { proposeGolfWeek } from "../services/golfWeek.js";
import { GolfImportError, importTrainingDocument } from "../services/golfImport.js";
import { isDayKey } from "../../lib/dates.js";
import { AuthedRequest } from "../../lib/requireAuth.js";

export const golfRouter = Router();

const golfTypeSchema = z.enum(["GOLF_RANGE", "GOLF_SHORT_GAME", "GOLF_PUTTING", "GOLF_SIMULATOR"]);

const generatePlanSchema = z.object({
  estimatedMinutes: z.number().int().positive().optional(),
});

// POST /golf/plan/:type - generate an AI practice plan for Range, Short
// Game, or Putting. Round is intentionally not supported here — a round
// isn't a practice session to generate drills for.
golfRouter.post("/plan/:type", async (req: AuthedRequest, res) => {
  const parsedType = golfTypeSchema.safeParse(req.params.type.toUpperCase());
  if (!parsedType.success) {
    return res.status(400).json({
      error: "type must be one of GOLF_RANGE, GOLF_SHORT_GAME, GOLF_PUTTING, GOLF_SIMULATOR (Round isn't supported — nothing to generate drills for)",
    });
  }

  const parsedBody = generatePlanSchema.safeParse(req.body ?? {});
  if (!parsedBody.success) {
    return res.status(400).json({ error: parsedBody.error.flatten() });
  }

  try {
    const plan = await generateGolfSessionPlan(
      req.userId!,
      parsedType.data as GolfSessionType,
      parsedBody.data.estimatedMinutes
    );
    res.status(201).json(plan);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to generate golf session" });
  }
});

const importSchema = z.object({
  // Plain text the app pulled out of the person's Word document on their
  // device (frontend/src/lib/docxText.ts); the file itself never reaches us.
  text: z.string().min(1).max(200_000),
  fileName: z.string().max(200).optional(),
  // Set when importing into a golf session already on the calendar, so the
  // first golf session fits that session's type.
  type: golfTypeSchema.optional(),
  estimatedMinutes: z.number().int().positive().max(600).optional(),
});

// POST /golf/import { text, fileName?, type?, estimatedMinutes? } - read a
// training document into sessions (services/golfImport.ts): golf practice
// with drills, and strength/mobility workouts with exercises, plus the days a
// weekly schedule gives them. Nothing is saved here. The app shows a preview,
// then saves what the person ticks: golf through /calendar, workouts to the
// library (/saved-sessions) and, if chosen, the calendar as their own sessions.
golfRouter.post("/import", async (req: AuthedRequest, res) => {
  const parsed = importSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    const doc = await importTrainingDocument(req.userId!, parsed.data.text, {
      type: parsed.data.type as GolfSessionType | undefined,
      targetMinutes: parsed.data.estimatedMinutes,
      fileName: parsed.data.fileName,
    });
    res.json(doc);
  } catch (err) {
    if (err instanceof GolfImportError) return res.status(422).json({ error: err.message });
    console.error(err);
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to import the document" });
  }
});

// POST /golf/week { from: "YYYY-MM-DD" } - propose golf practice for the 7 days
// starting at `from` (the person's today), from their round notes, recent
// practice, golf ambition and the time they have free. Nothing is saved; the
// app adds the sessions the person accepts through POST /calendar.
golfRouter.post("/week", async (req: AuthedRequest, res) => {
  const from = req.body?.from;
  if (!isDayKey(from)) return res.status(400).json({ error: "from must be a day like 2026-10-18" });
  try {
    res.json(await proposeGolfWeek(req.userId!, from));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to propose a golf week" });
  }
});
