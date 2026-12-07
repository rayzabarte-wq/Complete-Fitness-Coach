import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, NutritionActivityLevel, NutritionFigures, NutritionGoalSetting, NutritionTargetsResponse } from "../lib/api.js";

// Daily nutrition targets, shown at the top of Log > Nutrition so the logged
// days can be read against them. The person picks an activity level and a
// goal (saved to their account); the numbers come from the server, worked out
// from their latest weigh-in (backend/src/services/nutritionTargets.ts). With
// no weigh-in yet they can type a weight to see targets straight away.
// The evidence behind every number is in /nutrition-help.html.

const GOALS: { id: NutritionGoalSetting; label: string }[] = [
  { id: "FAT_LOSS", label: "Lose fat" },
  { id: "STANDARD", label: "Standard" },
  { id: "MUSCLE_GAIN", label: "Build" },
];

const KG_PER_LB = 0.45359237;

// How the 14-day average compares with a target. Within 10% counts as on
// target; the signal is the text and tick, not colour alone.
function versus(avg: number | null, target: number): { text: string; hit: boolean } | null {
  if (avg === null || target <= 0) return null;
  const pct = Math.round(((avg - target) / target) * 100);
  if (Math.abs(pct) <= 10) return { text: "✓ on target", hit: true };
  return { text: pct > 0 ? `${pct}% over` : `${-pct}% under`, hit: false };
}

export default function NutritionTargets({ average }: { average: NutritionFigures | null }) {
  const [data, setData] = useState<NutritionTargetsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unit, setUnit] = useState<"kg" | "st">("kg");
  const [kg, setKg] = useState("");
  const [st, setSt] = useState("");
  const [lb, setLb] = useState("");

  // A typed-in weight, only used when there's no weigh-in to work from.
  const enteredKg = (() => {
    if (unit === "kg") return kg.trim() === "" ? undefined : Number(kg);
    if (st.trim() === "") return undefined;
    const pounds = lb.trim() === "" ? 0 : Number(lb);
    if (!(pounds >= 0 && pounds < 14)) return NaN;
    return (Number(st) * 14 + pounds) * KG_PER_LB;
  })();

  const load = useCallback((weightKg?: number) => {
    api
      .getNutritionTargets(weightKg !== undefined && Number.isFinite(weightKg) ? { weightKg: Math.round(weightKg * 10) / 10 } : {})
      .then((r) => {
        setData(r);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Couldn't work out your targets"));
  }, []);
  useEffect(() => load(), [load]);

  async function change(next: { activity?: NutritionActivityLevel; goal?: NutritionGoalSetting }) {
    if (!data) return;
    setData({ ...data, settings: { ...data.settings, ...next } }); // instant feedback while saving
    try {
      await api.setNutritionTargetSettings(next);
      load(data.weight?.source === "ENTERED" ? data.weight.kg : undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save");
    }
  }

  function preview(e: React.FormEvent) {
    e.preventDefault();
    if (enteredKg === undefined || !Number.isFinite(enteredKg) || enteredKg < 30 || enteredKg > 300) {
      setError(unit === "st" ? "Enter stone, and pounds under 14 (between 4 st 10 lb and 47 st 3 lb)." : "Enter a weight between 30 and 300 kg.");
      return;
    }
    load(enteredKg);
  }

  if (!data) return <p className="text-dim">{error ?? "Working out your targets…"}</p>;

  const { settings, levels, targets, weight } = data;
  const level = levels.find((l) => l.id === settings.activity) ?? levels[1];
  const rows: { label: string; value: string; avg: ReturnType<typeof versus> }[] = targets
    ? [
        { label: "Calories", value: `${targets.calories.toLocaleString()} kcal`, avg: versus(average?.calories ?? null, targets.calories) },
        { label: "Protein", value: `${targets.proteinG} g`, avg: versus(average?.proteinG ?? null, targets.proteinG) },
        { label: "Carbs", value: `${targets.carbsG} g`, avg: versus(average?.carbsG ?? null, targets.carbsG) },
        { label: "Fat", value: `${targets.fatG} g`, avg: versus(average?.fatG ?? null, targets.fatG) },
        { label: "Fibre", value: `${targets.fibreG} g`, avg: null },
        { label: "Water", value: `${targets.waterL} L+`, avg: null },
      ]
    : [];
  const hasAverage = rows.some((r) => r.avg);

  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <strong style={{ color: "var(--navy)" }}>Daily targets</strong>
        <a href="/nutrition-help.html" style={{ fontSize: 13, color: "var(--accent)" }}>
          How these are worked out
        </a>
      </div>

      <label style={{ display: "block", marginTop: 10, fontSize: 13 }}>
        <span className="text-dim">Activity level</span>
        <select
          id="nutrition-activity"
          value={settings.activity}
          onChange={(e) => change({ activity: e.target.value as NutritionActivityLevel })}
          style={{ width: "100%", padding: 8, marginTop: 4, fontSize: 16 }}
        >
          {levels.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label} · {l.kcalPerKg[settings.goal]} kcal/kg
            </option>
          ))}
        </select>
      </label>
      <p className="text-dim" style={{ fontSize: 12, margin: "4px 0 0" }}>
        {level.summary}.{" "}
        <a href="/nutrition-help.html#activity" style={{ color: "var(--accent)" }}>
          Examples by sport
        </a>
      </p>

      <div role="group" aria-label="Goal" style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6, marginTop: 10 }}>
        {GOALS.map((g) => {
          const on = settings.goal === g.id;
          return (
            <button
              key={g.id}
              type="button"
              aria-pressed={on}
              onClick={() => change({ goal: g.id })}
              style={{
                minHeight: 44,
                borderRadius: 10,
                fontWeight: 600,
                fontSize: 13,
                cursor: "pointer",
                border: on ? "2px solid var(--accent)" : "1px solid var(--border)",
                background: on ? "var(--accent-soft)" : "var(--surface)",
                color: on ? "var(--accent)" : "var(--text)",
              }}
            >
              {g.label}
              <span style={{ display: "block", fontWeight: 400, fontSize: 11 }}>{level.kcalPerKg[g.id]} kcal/kg</span>
            </button>
          );
        })}
      </div>

      {!weight && (
        <form onSubmit={preview} style={{ marginTop: 12 }}>
          <p style={{ fontSize: 13, margin: "0 0 6px" }}>
            Targets are worked out from your bodyweight. Add a weigh-in under{" "}
            <Link to="/progress" style={{ color: "var(--accent)" }}>
              Progress
            </Link>{" "}
            and they'll follow your scale, or enter your weight to see them now:
          </p>
          <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
            {unit === "kg" ? (
              <input id="nutrition-weight-kg" type="number" inputMode="decimal" placeholder="kg" value={kg} onChange={(e) => setKg(e.target.value)} style={{ width: 90, padding: 8, fontSize: 16 }} />
            ) : (
              <>
                <input id="nutrition-weight-st" type="number" inputMode="numeric" placeholder="st" value={st} onChange={(e) => setSt(e.target.value)} style={{ width: 64, padding: 8, fontSize: 16 }} />
                <input id="nutrition-weight-lb" type="number" inputMode="decimal" placeholder="lb" value={lb} onChange={(e) => setLb(e.target.value)} style={{ width: 64, padding: 8, fontSize: 16 }} />
              </>
            )}
            <select value={unit} onChange={(e) => setUnit(e.target.value as "kg" | "st")} aria-label="Weight unit" style={{ padding: 8, fontSize: 16 }}>
              <option value="kg">kg</option>
              <option value="st">st &amp; lb</option>
            </select>
            <button className="button-secondary" type="submit">
              Show
            </button>
          </div>
        </form>
      )}

      {targets && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, marginTop: 12, textAlign: "center" }}>
            {rows.map((r) => (
              <div key={r.label} style={{ background: "var(--surface-2)", borderRadius: 10, padding: "8px 4px" }}>
                <div style={{ fontWeight: 700, fontSize: 16, whiteSpace: "nowrap" }}>{r.value}</div>
                <div className="text-dim" style={{ fontSize: 12 }}>
                  {r.label}
                </div>
                {r.avg && (
                  <div style={{ fontSize: 11, marginTop: 2, fontWeight: r.avg.hit ? 700 : 400, color: r.avg.hit ? "var(--good)" : "var(--text-dim)" }}>{r.avg.text}</div>
                )}
              </div>
            ))}
          </div>
          <p className="text-dim" style={{ fontSize: 12, margin: "8px 0 0" }}>
            {weight?.source === "LATEST_WEIGH_IN" && weight.measuredAt
              ? `From your weigh-in of ${weight.kg} kg on ${new Date(weight.measuredAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}.`
              : `From the weight you entered (${weight?.kg} kg). It isn't saved.`}
            {hasAverage && " Under each figure: your average over the days below, within 10% counts as on target."}
          </p>
          {targets.warnings.map((w) => (
            <p key={w} style={{ fontSize: 13, margin: "8px 0 0", color: "var(--danger)" }}>
              {w}
            </p>
          ))}
          <details style={{ marginTop: 8, fontSize: 13 }}>
            <summary style={{ cursor: "pointer", color: "var(--navy)", fontWeight: 600 }}>The six steps</summary>
            <ol style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              {targets.steps.map((s) => (
                <li key={s.step} style={{ marginBottom: 4 }}>
                  {s.label}: <span className="text-dim">{s.formula}</span> = <strong>{s.result}</strong>
                </li>
              ))}
            </ol>
          </details>
        </>
      )}
      {error && <p style={{ color: "var(--danger)", fontSize: 13, margin: "8px 0 0" }}>{error}</p>}
    </div>
  );
}
