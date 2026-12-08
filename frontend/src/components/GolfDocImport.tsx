import { useRef, useState } from "react";
import { api, GolfSessionType, ImportedDocument, ImportedSession, PlannedDrill, Weekday } from "../lib/api.js";
import { DocReadError, readDocumentText } from "../lib/docxText.js";
import { formatLocalDateKey } from "../lib/location.js";
import { fullLabelFor } from "../lib/sessionTypes.js";

// "Import from a Word document": a training plan (a coach's notes, a drill
// sheet) becomes sessions in the app in one go. The file is read on the device
// (lib/docxText.ts) and only its text goes to POST /golf/import, which returns
// every session it found:
//  - golf practice → a golf session with its drills (into the open session if
//    there is one, otherwise a new one);
//  - strength / mobility workouts → saved to the library of the person's own
//    sessions (Log, "your own" sessions), to reuse any day.
// A preview lists them with a tick each, and, if the document has a weekly
// schedule, offers to put them on those days this week. Nothing is saved until
// the person confirms.

const WEEKDAY_INDEX: Record<Weekday, number> = { SUNDAY: 0, MONDAY: 1, TUESDAY: 2, WEDNESDAY: 3, THURSDAY: 4, FRIDAY: 5, SATURDAY: 6 };

/** The next date (today included) that falls on this weekday. */
function nextDate(day: Weekday): Date {
  const d = new Date();
  d.setDate(d.getDate() + ((WEEKDAY_INDEX[day] - d.getDay() + 7) % 7));
  return d;
}
const asCalendarDate = (d: Date) => new Date(formatLocalDateKey(d)).toISOString();
const short = (d: Date) => d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

export interface ImportDone {
  summary: string;
  notes: string[];
  /** The golf session that now holds imported drills (to open it in the log). */
  golfSessionId: string | null;
  golfDrills: PlannedDrill[] | null;
}

export default function GolfDocImport({
  into,
  label = "Import from a Word document",
  onDone,
}: {
  /** A golf session on the calendar with no drills yet: the first golf session in the document goes into it. */
  into?: { id: string; type: GolfSessionType; estimatedMinutes: number | null; hasNotes: boolean };
  label?: string;
  onDone: (result: ImportDone) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [doc, setDoc] = useState<{ data: ImportedDocument; fileName: string } | null>(null);
  const [chosen, setChosen] = useState<boolean[]>([]);
  const [useDays, setUseDays] = useState(true);

  async function pick(file: File | undefined) {
    if (!file) return;
    setError(null);
    try {
      setBusy("Reading the document…");
      const text = await readDocumentText(file);
      setBusy("Finding the sessions…");
      const data = await api.importGolfDoc({ text, fileName: file.name, type: into?.type, estimatedMinutes: into?.estimatedMinutes ?? undefined });
      setDoc({ data, fileName: file.name });
      setChosen(data.sessions.map(() => true));
      setUseDays(data.sessions.some((s) => s.days.length > 0));
    } catch (e) {
      setError(e instanceof DocReadError || e instanceof Error ? e.message : "Couldn't import that document");
    } finally {
      setBusy(null);
      if (input.current) input.current.value = ""; // allow picking the same file again
    }
  }

  if (!doc) {
    return (
      <div style={{ marginTop: 8 }}>
        <input
          ref={input}
          type="file"
          accept=".docx,.txt,.md,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
          onChange={(e) => pick(e.target.files?.[0])}
          style={{ display: "none" }}
          aria-hidden="true"
          tabIndex={-1}
        />
        <button className="button-secondary" onClick={() => input.current?.click()} disabled={busy !== null} style={{ width: "100%" }}>
          {busy ?? label}
        </button>
        <p className="text-dim" style={{ fontSize: 12, margin: "4px 0 0" }}>
          A .docx (or .txt) training plan, for example from a coach. Golf practice becomes golf sessions; home or gym workouts are saved as your own strength sessions. You'll see what was found before anything is saved.
        </p>
        {error && <p style={{ color: "var(--danger)", fontSize: 12, margin: "6px 0 0" }}>{error}</p>}
      </div>
    );
  }

  const { data, fileName } = doc;
  const firstGolf = data.sessions.findIndex((s) => s.kind === "GOLF");
  const anyDays = data.sessions.some((s) => s.days.length > 0);

  // Where each session will go, in words, for the preview.
  function destination(s: ImportedSession, i: number): string {
    const dates = useDays && s.days.length ? s.days.map((d) => short(nextDate(d))).join(", ") : null;
    if (s.kind === "GOLF") {
      if (into && i === firstGolf) return "Into the session you have open";
      return `On your calendar: ${dates ?? `today (${short(new Date())})`}`;
    }
    return dates ? `Saved to your library, and on your calendar: ${dates}` : "Saved to your library, to add to any day";
  }

  function notesFor(s: ImportedSession): string {
    return [s.focusSummary ? `Focus: ${s.focusSummary}` : "", `From ${fileName}`, ...data.guidance.map((g) => `• ${g}`)].filter(Boolean).join("\n");
  }

  async function saveToLibrary(s: Extract<ImportedSession, { kind: "STRENGTH" }>) {
    const base = { estimatedMinutes: s.estimatedMinutes, notes: notesFor(s).slice(0, 1000), exercises: s.exercises };
    for (let n = 1; n <= 5; n++) {
      const name = n === 1 ? s.title : `${s.title.slice(0, 74)} (${n})`;
      try {
        return await api.createSavedSession({ ...base, name });
      } catch (e: any) {
        if (e?.status !== 409) throw e; // name taken: try the next one
      }
    }
    throw new Error(`"${s.title}" is already in your library several times. Rename one and try again.`);
  }

  async function confirm() {
    setError(null);
    setBusy("Saving…");
    const done: string[] = [];
    const savedIdx: number[] = [];
    let golfSessionId: string | null = null;
    let golfDrills: PlannedDrill[] | null = null;
    try {
      for (let i = 0; i < data.sessions.length; i++) {
        if (!chosen[i]) continue;
        const s = data.sessions[i];
        const days = useDays ? s.days : [];
        if (s.kind === "GOLF") {
          const drills: PlannedDrill[] = s.drills.map((d) => ({ name: d.name, club: d.club ?? null, detail: d.detail, minutes: d.minutes, done: false, comment: "" }));
          if (into && i === firstGolf) {
            await api.updatePlannedSession(into.id, { drills, ...(into.hasNotes ? {} : { notes: notesFor(s) }) });
            golfSessionId = into.id;
            golfDrills = drills;
            done.push(`${s.title} added to your open session`);
          } else {
            const dates = days.length ? days.map(nextDate) : [new Date()];
            for (const d of dates) {
              const created = await api.createPlannedSession({ date: asCalendarDate(d), type: s.sessionType, estimatedMinutes: s.totalMinutes || undefined, drills, notes: notesFor(s) });
              golfSessionId ??= created.id;
              golfDrills ??= drills;
            }
            done.push(`${s.title} (${fullLabelFor(s.sessionType).toLowerCase()}) on ${dates.map(short).join(", ")}`);
          }
        } else {
          const saved = await saveToLibrary(s);
          for (const d of days.map(nextDate)) {
            await api.createPlannedSession({
              date: asCalendarDate(d),
              type: "STRENGTH",
              adHoc: true,
              title: saved.name,
              estimatedMinutes: s.estimatedMinutes ?? undefined,
              drills: s.exercises.map((e) => ({ name: e.name, detail: e.detail, minutes: 0, done: false, comment: "" })),
              notes: notesFor(s),
            });
            await api.markSavedSessionUsed(saved.id).catch(() => undefined);
          }
          done.push(`${saved.name} saved to your library${days.length ? ` and planned on ${days.map((d) => short(nextDate(d))).join(", ")}` : ""}`);
        }
        savedIdx.push(i);
      }
      setDoc(null);
      onDone({ summary: done.join("; ") + ".", notes: data.notes, golfSessionId, golfDrills });
    } catch (e) {
      // Anything already saved stays saved: untick it, so trying again doesn't
      // add it twice, and say what got through.
      setChosen((cur) => cur.map((c, n) => c && !savedIdx.includes(n)));
      setError(`${e instanceof Error ? e.message : "Couldn't save everything"}${done.length ? ` Already saved: ${done.join("; ")}.` : ""}`);
    } finally {
      setBusy(null);
    }
  }

  const count = chosen.filter(Boolean).length;
  return (
    <div className="card" style={{ marginTop: 8, borderLeft: "4px solid var(--accent)" }}>
      <strong style={{ fontSize: 14 }}>Found in {fileName}</strong>
      {data.sessions.map((s, i) => (
        <label key={i} style={{ display: "grid", gridTemplateColumns: "24px 1fr", gap: 6, alignItems: "start", marginTop: 10, cursor: "pointer" }}>
          <input type="checkbox" checked={chosen[i]} onChange={(e) => setChosen(chosen.map((c, n) => (n === i ? e.target.checked : c)))} style={{ width: 20, height: 20, marginTop: 1 }} />
          <span>
            <span style={{ fontWeight: 600, fontSize: 14 }}>{s.title}</span>
            <span className="text-dim" style={{ display: "block", fontSize: 12 }}>
              {s.kind === "GOLF"
                ? `Golf · ${fullLabelFor(s.sessionType)} · ${s.drills.length} drill${s.drills.length === 1 ? "" : "s"} · ${s.totalMinutes} min`
                : `Strength (your own) · ${s.exercises.length} exercise${s.exercises.length === 1 ? "" : "s"}${s.estimatedMinutes ? ` · ${s.estimatedMinutes} min` : ""}`}
            </span>
            <span style={{ display: "block", fontSize: 12, marginTop: 2 }}>
              {(s.kind === "GOLF" ? s.drills.map((d) => `${d.name}${d.minutes ? ` (${d.minutes} min)` : ""}`) : s.exercises.map((e) => e.name)).join(" · ")}
            </span>
            <span style={{ display: "block", fontSize: 12, marginTop: 2, color: "var(--accent)" }}>→ {destination(s, i)}</span>
          </span>
        </label>
      ))}

      {anyDays && (
        <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 12, fontSize: 13, cursor: "pointer" }}>
          <input type="checkbox" checked={useDays} onChange={(e) => setUseDays(e.target.checked)} style={{ width: 20, height: 20 }} />
          Put them on the days in the document's weekly schedule (the next of each day)
        </label>
      )}

      {data.guidance.length > 0 && (
        <div style={{ marginTop: 10, fontSize: 12 }}>
          <span className="text-dim">Kept in each session's notes:</span>
          <ul style={{ margin: "2px 0 0", paddingLeft: 18 }}>
            {data.guidance.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        </div>
      )}

      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button className="button-primary" onClick={confirm} disabled={busy !== null || count === 0} style={{ flex: 1 }}>
          {busy ?? `Add ${count} session${count === 1 ? "" : "s"}`}
        </button>
        <button className="button-quiet" onClick={() => setDoc(null)} disabled={busy !== null}>
          Cancel
        </button>
      </div>
      {error && <p style={{ color: "var(--danger)", fontSize: 12, margin: "6px 0 0" }}>{error}</p>}
    </div>
  );
}
