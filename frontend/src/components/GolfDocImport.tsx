import { useRef, useState } from "react";
import { api, GolfSessionType, ImportedGolfSession } from "../lib/api.js";
import { DocReadError, readDocumentText } from "../lib/docxText.js";

// "Import from a Word document" for golf practice. The file is read on the
// device (lib/docxText.ts) and only its text goes to POST /golf/import, which
// turns it into drills. The parent decides where they go: onto a session
// already on the calendar, or a new session for today (see GolfPracticeLog).

export default function GolfDocImport({
  type,
  estimatedMinutes,
  label = "Import from a Word document",
  onImported,
}: {
  /** The session's type when importing into one; left out to read it from the document. */
  type?: GolfSessionType;
  estimatedMinutes?: number;
  label?: string;
  onImported: (session: ImportedGolfSession, fileName: string) => Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    setError(null);
    try {
      setBusy("Reading the document…");
      const text = await readDocumentText(file);
      setBusy("Turning it into drills…");
      const session = await api.importGolfDoc({ text, fileName: file.name, type, estimatedMinutes });
      setBusy("Saving…");
      await onImported(session, file.name);
    } catch (e) {
      setError(e instanceof DocReadError || e instanceof Error ? e.message : "Couldn't import that document");
    } finally {
      setBusy(null);
      if (input.current) input.current.value = ""; // allow picking the same file again
    }
  }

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
        A .docx (or .txt) with your drills, for example from a coach. The drills are kept as written, in the same order.
      </p>
      {error && <p style={{ color: "var(--danger)", fontSize: 12, margin: "6px 0 0" }}>{error}</p>}
    </div>
  );
}
