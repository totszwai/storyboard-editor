export interface SceneMetadata {
  title?: string;
  status?: string;
  pov?: string;
  time?: string;
  location?: string;
  purpose?: string;
}

export interface SceneMetadataResult {
  metadata: SceneMetadata | null;
  /** Character offset in the text where the prose begins (after any header block and its separator). */
  proseStart: number;
}

const MAX_HEADER_LINES = 6;
const SEPARATOR_RE = /^---[ \t]*\r?$/;
const KEY_VALUE_RE = /^([A-Za-z][A-Za-z _-]*?)\s*:\s*(.*)$/;

interface HeaderBlock {
  fields: Record<string, string>;
  label?: string;
  proseStart: number;
}

function splitLines(text: string): { line: string; start: number; end: number }[] {
  const lines: { line: string; start: number; end: number }[] = [];
  let start = 0;
  while (start < text.length) {
    const newline = text.indexOf("\n", start);
    const end = newline === -1 ? text.length : newline + 1;
    lines.push({ line: text.slice(start, newline === -1 ? text.length : newline), start, end });
    start = end;
  }
  return lines;
}

/** Finds a short plain header block followed by a standalone `---` line. */
function findHeaderBlock(text: string): HeaderBlock | null {
  const lines = splitLines(text);
  const separatorIndex = lines.findIndex((entry) => SEPARATOR_RE.test(entry.line));
  if (separatorIndex === -1) return null;

  const blockLines = lines
    .slice(0, separatorIndex)
    .map((entry) => entry.line.replace(/\r$/, "").trim())
    .filter((line) => line.length > 0);
  if (blockLines.length === 0 || blockLines.length > MAX_HEADER_LINES) return null;

  const fields: Record<string, string> = {};
  const labelParts: string[] = [];
  let sawKey = false;
  for (const line of blockLines) {
    let sawKeyOnLine = false;
    for (const segment of line.split(" | ").map((part) => part.trim()).filter(Boolean)) {
      const match = KEY_VALUE_RE.exec(segment);
      if (match) {
        sawKey = true;
        sawKeyOnLine = true;
        fields[match[1]!.toLowerCase()] = match[2]!.trim();
      } else if (!sawKeyOnLine) {
        // Keyless segments before the first key on their line, e.g. "Passage 01 | Noon at the Copper Mill | POV: ...".
        labelParts.push(segment);
      }
    }
  }
  if (!sawKey) return null;

  let proseStart = lines[separatorIndex]!.end;
  while (proseStart < text.length && /\s/.test(text[proseStart]!)) proseStart++;
  return { fields, label: labelParts.length > 0 ? labelParts.join(" | ") : undefined, proseStart };
}

const STATUS_LINE_RE = /^Status\s*:/i;
const PASSAGE_LINE_RE = /^Passage\s+\d+\s*\|/i;

/**
 * Header without a `---` separator: a leading `Status:` line, optionally followed by one
 * `Passage NN | ...` line. Only applies when the first non-blank line starts with `Status:`.
 */
function findUnseparatedStatusHeader(text: string): HeaderBlock | null {
  const lines = splitLines(text);
  let index = 0;
  while (index < lines.length && lines[index]!.line.trim() === "") index++;
  if (index >= lines.length || !STATUS_LINE_RE.test(lines[index]!.line.trim())) return null;

  const headerLines = [lines[index]!];
  let next = index + 1;
  while (next < lines.length && lines[next]!.line.trim() === "") next++;
  if (next < lines.length && PASSAGE_LINE_RE.test(lines[next]!.line.trim())) headerLines.push(lines[next]!);

  const fields: Record<string, string> = {};
  const labelParts: string[] = [];
  for (const entry of headerLines) {
    let sawKeyOnLine = false;
    for (const segment of entry.line.trim().split(" | ").map((part) => part.trim()).filter(Boolean)) {
      const match = KEY_VALUE_RE.exec(segment);
      if (match) {
        sawKeyOnLine = true;
        fields[match[1]!.toLowerCase()] = match[2]!.trim();
      } else if (!sawKeyOnLine) {
        labelParts.push(segment);
      }
    }
  }

  let proseStart = headerLines[headerLines.length - 1]!.end;
  while (proseStart < text.length && /\s/.test(text[proseStart]!)) proseStart++;
  return { fields, label: labelParts.length > 0 ? labelParts.join(" | ") : undefined, proseStart };
}

function readText(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number") return String(value);
  return undefined;
}

function readFrontmatter(data: Record<string, unknown> | null | undefined): SceneMetadata {
  if (!data) return {};
  const staging = data.staging && typeof data.staging === "object" ? (data.staging as Record<string, unknown>) : {};
  const metadata: SceneMetadata = {
    title: readText(data.title),
    status: readText(data.status) ?? readText(data.canon_status),
    pov: readText(data.pov),
    time: readText(data.time) ?? readText(data.time_of_day),
    location: readText(data.location) ?? readText(staging.location),
    purpose: readText(data.purpose) ?? readText(data.goal),
  };
  return metadata;
}

/**
 * Extracts scene metadata from YAML frontmatter fields (which win) and/or a plain
 * header block before the first `---` line, and reports where the prose starts.
 */
export function parseSceneMetadata(
  text: string,
  frontmatter?: Record<string, unknown> | null,
): SceneMetadataResult {
  const header = findHeaderBlock(text) ?? findUnseparatedStatusHeader(text);
  const fromFrontmatter = readFrontmatter(frontmatter);
  const fields = header?.fields ?? {};

  const metadata: SceneMetadata = {
    title: fromFrontmatter.title ?? fields.title ?? header?.label,
    status: fromFrontmatter.status ?? fields.status,
    pov: fromFrontmatter.pov ?? fields.pov,
    time: fromFrontmatter.time ?? fields.time,
    location: fromFrontmatter.location ?? fields.location,
    purpose: fromFrontmatter.purpose ?? fields.purpose,
  };
  const hasAny = Object.values(metadata).some((value) => value !== undefined);
  return { metadata: hasAny ? metadata : null, proseStart: header?.proseStart ?? 0 };
}

/** Re-attaches the untouched header prefix after the user edits the visible prose. */
export function replaceProseAfterMetadata(original: string, proseStart: number, nextProse: string): string {
  return original.slice(0, proseStart) + nextProse;
}
