// Reads the text out of a Word document (.docx) in the browser, so only the
// text, not the file, is sent to the server (POST /golf/import). No library:
// a .docx is a zip file whose body is word/document.xml, and modern browsers
// can unzip ("deflate-raw") with DecompressionStream.
//
// Keeps the structure the import needs to see: one paragraph per line, list
// items as "- ", tabs, line breaks, and table rows as "cell | cell | cell".

export class DocReadError extends Error {}

/** Longest text sent for import; the server reads up to 30,000 characters. */
export const MAX_DOC_CHARS = 60_000;

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new DocReadError("This browser can't open Word files. Please update it, or paste the text into a .txt file instead.");
  }
  const stream = new Blob([new Uint8Array(data)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Finds one file inside a zip and returns its bytes, or null if absent. */
export async function readZipEntry(buf: ArrayBuffer, wanted: string): Promise<Uint8Array | null> {
  const b = new Uint8Array(buf);
  // End of central directory: the last record, within 64 KB of the end.
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i--) {
    if (u32(b, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new DocReadError("That file isn't a Word document (.docx).");
  const count = u16(b, eocd + 10);
  let p = u32(b, eocd + 16);
  const decoder = new TextDecoder();
  for (let n = 0; n < count && p + 46 <= b.length; n++) {
    if (u32(b, p) !== 0x02014b50) break;
    const method = u16(b, p + 10);
    const size = u32(b, p + 20);
    const nameLen = u16(b, p + 28);
    const extraLen = u16(b, p + 30);
    const commentLen = u16(b, p + 32);
    const local = u32(b, p + 42);
    const name = decoder.decode(b.subarray(p + 46, p + 46 + nameLen));
    if (name === wanted) {
      const start = local + 30 + u16(b, local + 26) + u16(b, local + 28);
      const data = b.subarray(start, start + size);
      if (method === 0) return data;
      if (method === 8) return inflateRaw(data);
      throw new DocReadError("This Word document uses a format the app can't read. Try saving it again as .docx.");
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decodeEntities = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e.toLowerCase()]
  );

/** Turns word/document.xml into plain text, keeping lines, lists and tables. */
export function documentXmlToText(xml: string): string {
  const token = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:(?:br|cr)(?:\s[^>]*)?\/>|<w:numPr>|<\/w:p>|<w:tc(?:\s[^>]*)?>|<\/w:tc>|<\/w:tr>/g;
  let out = "";
  let line = "";
  let listItem = false;
  let cellDepth = 0;
  const endLine = () => {
    const t = line.trim();
    if (t) out += (listItem ? "- " : "") + t + "\n";
    line = "";
    listItem = false;
  };
  for (const m of xml.matchAll(token)) {
    const tag = m[0];
    if (m[1] !== undefined) line += decodeEntities(m[1]);
    else if (tag === "<w:tab/>") line += "\t";
    else if (tag.startsWith("<w:br") || tag.startsWith("<w:cr")) line += cellDepth ? " " : "\n";
    else if (tag === "<w:numPr>") listItem = true;
    else if (tag.startsWith("<w:tc")) cellDepth++;
    else if (tag === "</w:tc>") {
      cellDepth = Math.max(0, cellDepth - 1);
      line = line.trimEnd() + " | ";
    } else if (tag === "</w:tr>") {
      line = line.replace(/\s*\|\s*$/, "");
      endLine();
    } else if (tag === "</w:p>") {
      if (cellDepth) line = line.trimEnd() + " ";
      else endLine();
    }
  }
  endLine();
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Reads a chosen file as text for import: .docx is unzipped and parsed; .txt
 * and .md are read as they are. Old .doc files and PDFs are refused with a
 * hint, since they can't be read here.
 */
export async function readDocumentText(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  if (file.size > 15 * 1024 * 1024) throw new DocReadError("That file is too big (over 15 MB). Try a copy without pictures.");
  if (name.endsWith(".txt") || name.endsWith(".md")) return (await file.text()).slice(0, MAX_DOC_CHARS);
  if (name.endsWith(".doc")) throw new DocReadError("That's an older Word file (.doc). Open it in Word and save it as .docx, then try again.");
  if (name.endsWith(".pdf")) throw new DocReadError("PDFs can't be imported yet. Save the document as .docx, or copy its text into a .txt file.");
  const xml = await readZipEntry(await file.arrayBuffer(), "word/document.xml");
  if (!xml) throw new DocReadError("That file isn't a Word document (.docx).");
  const text = documentXmlToText(new TextDecoder().decode(xml));
  if (!text) throw new DocReadError("No text was found in that document.");
  return text.slice(0, MAX_DOC_CHARS);
}
