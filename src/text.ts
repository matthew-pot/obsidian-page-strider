/**
 * Text helpers that do not depend on Obsidian, so that they can be unit-tested with Node (see test/).
 */

/** Splits a note into its frontmatter block (with both fences) and its body. */
export function splitFrontmatter(text: string): { fm: string; body: string; fmLines: number } {
  const m = text.match(/^---\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/);
  if (!m) return { fm: "", body: text, fmLines: 0 };
  return { fm: m[0], body: text.slice(m[0].length), fmLines: (m[0].match(/\n/g) ?? []).length };
}

const collator = new Intl.Collator(undefined, { usage: "sort", sensitivity: "base", numeric: true });

/** Compares names the way the file explorer does: case-insensitive, with numbers in numeric order. */
export function compareNames(a: string, b: string): number {
  return collator.compare(a, b);
}

/** What sortEntries needs to know about a file or folder. */
export interface SortKeys<T> {
  name(item: T): string;
  mtime(item: T): number;
  ctime(item: T): number;
}

/**
 * Sorts files by one of the file explorer's sort settings. In Obsidian's sort settings the plain time
 * settings mean newest first and "Reverse" means oldest first. Ties are broken by name.
 */
export function sortEntries<T>(items: readonly T[], sortOrder: string | null, k: SortKeys<T>): T[] {
  const arr = items.slice();
  const byName = (a: T, b: T) => compareNames(k.name(a), k.name(b));
  switch (sortOrder) {
    case "alphabeticalReverse":
      return arr.sort((a, b) => byName(b, a));
    case "byModifiedTime":
      return arr.sort((a, b) => k.mtime(b) - k.mtime(a) || byName(a, b));
    case "byModifiedTimeReverse":
      return arr.sort((a, b) => k.mtime(a) - k.mtime(b) || byName(a, b));
    case "byCreatedTime":
      return arr.sort((a, b) => k.ctime(b) - k.ctime(a) || byName(a, b));
    case "byCreatedTimeReverse":
      return arr.sort((a, b) => k.ctime(a) - k.ctime(b) || byName(a, b));
    case "alphabetical":
    default:
      return arr.sort(byName);
  }
}

/** Collapses whitespace, for comparing rendered text with source text. */
export function normalizeSpace(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/**
 * Runs of plain text in a line or a rendered block, longest first. Markdown marks (emphasis, links, headings,
 * list and quote markers, table pipes) may sit between them in the source, so they are compared run by run.
 * Only runs of at least `min` characters are kept, as shorter ones match too much.
 */
export function plainRuns(text: string, min = 4): string[] {
  return normalizeSpace(text)
    .split(/[*_`~=[\]()#|>!]+/)
    .map((r) => r.trim())
    .filter((r) => r.length >= min)
    .sort((a, b) => b.length - a.length);
}

/**
 * The line of `data` that holds the rendered block text `blockText`, if a run of it occurs exactly once in the
 * note. Used to put the cursor on the line that was clicked.
 */
export function lineOfBlockText(data: string, blockText: string): number | null {
  for (const r of plainRuns(blockText)) {
    const at = uniqueIndex(data, r.slice(0, 40));
    if (at !== null) return lineAtIndex(data, at);
  }
  // Rendered text has lost the marks that sit inside a run in the source ("with **bold** words"), so look for
  // shorter runs of words, longest first, that occur exactly once.
  for (const r of plainRuns(blockText)) {
    const words = r.split(" ");
    for (const size of [8, 5, 3, 2]) {
      if (size >= words.length) continue;
      for (let i = 0; i + size <= words.length; i++) {
        const probe = words.slice(i, i + size).join(" ");
        if (probe.length < 8) continue;
        const at = uniqueIndex(data, probe);
        if (at !== null) return lineAtIndex(data, at);
      }
    }
  }
  return null;
}

/**
 * Where `probe` occurs in `data`, if it occurs exactly once. Spaces in the probe match any whitespace, as a
 * paragraph can be wrapped over several lines in the source.
 */
function uniqueIndex(data: string, probe: string): number | null {
  if (!probe) return null;
  const re = new RegExp(probe.split(" ").map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"), "g");
  const first = re.exec(data);
  if (!first) return null;
  return re.exec(data) ? null : first.index;
}

/** The 0-based line that the character at `index` is on. */
export function lineAtIndex(data: string, index: number): number {
  let line = 0;
  const end = Math.min(index, data.length);
  for (let i = 0; i < end; i++) if (data.charCodeAt(i) === 10) line++;
  return line;
}

/** The index of the first character of a 0-based line (the end of the text past the last line). */
export function indexOfLine(data: string, line: number): number {
  let at = 0;
  for (let l = 0; l < line; l++) {
    const nl = data.indexOf("\n", at);
    if (nl < 0) return data.length;
    at = nl + 1;
  }
  return at;
}

/**
 * The text to look for in the rendered note to find a line of its source: the longest plain run of the line
 * (with its list, task, quote and heading marks removed), and how many times that run occurs before the line,
 * so that the right one of repeated texts is taken. Null for a line with no usable text.
 */
export function probeForLine(data: string, line: number): { run: string; before: number } | null {
  const lines = data.split("\n");
  const src = lines[line];
  if (src === undefined) return null;
  const stripped = src.replace(/^\s*(?:>\s*)*(?:[-*+]\s+\[.\]\s+|[-*+]\s+|\d+[.)]\s+|#{1,6}\s+)?/, "");
  const run = plainRuns(stripped)[0];
  if (!run) return null;
  const probe = run.slice(0, 40);
  const start = indexOfLine(data, line);
  let before = 0;
  for (let at = data.indexOf(probe); at >= 0 && at < start; at = data.indexOf(probe, at + 1)) before++;
  return { run: probe, before };
}

const TASK_RE = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)(.)\]/;

/**
 * Toggles the task on a 0-based line: an unchecked task becomes checked, anything else unchecked.
 * Returns null when the line is not a task, so that nothing is changed.
 */
export function toggleTaskLine(data: string, line: number): string | null {
  const eol = data.includes("\r\n") ? "\r\n" : "\n";
  const lines = data.split(/\r?\n/);
  const l = lines[line];
  if (l === undefined || !TASK_RE.test(l)) return null;
  lines[line] = l.replace(TASK_RE, (_m: string, head: string, c: string) => head + (c === " " ? "x" : " ") + "]");
  return lines.join(eol);
}

/**
 * Start offsets of every occurrence of `query` in `text`, case-insensitive, without overlaps.
 * Characters whose lower case has another length are compared as they are, so offsets always match `text`.
 */
export function findAll(text: string, query: string): number[] {
  const out: number[] = [];
  if (!query) return out;
  const hay = foldCase(text);
  const needle = foldCase(query);
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length)) out.push(at);
  return out;
}

/** Lower case, keeping the length of the text (characters whose lower case is longer are left as they are). */
export function foldCase(s: string): string {
  let out = "";
  for (const ch of s) {
    const low = ch.toLowerCase();
    out += low.length === ch.length ? low : ch;
  }
  return out;
}

/**
 * One note made of several, for "Combine notes into one note": each note's title as a heading,
 * then its body without frontmatter.
 */
export function combineNotes(notes: readonly { title: string; text: string }[]): string {
  return notes
    .map(({ title, text }) => {
      const body = splitFrontmatter(text).body.replace(/^\s*\n/, "").replace(/\s+$/, "");
      return body ? `# ${title}\n\n${body}\n` : `# ${title}\n`;
    })
    .join("\n");
}
