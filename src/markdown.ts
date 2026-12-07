import { parse as parseYaml } from "yaml";

export interface Task {
  /** 0-based line in the full file text (frontmatter included). */
  line: number;
  /** The exact line, used to verify the task before changing it. */
  raw: string;
  /** Task text without the checkbox or date markers. */
  text: string;
  done: boolean;
  /** Due date as AAAA-MM-DD: 📅, [due:: …], @AAAA-MM-DD, or the date of a daily note. */
  due: string | null;
  /** The heading the task sits under, if any. */
  section: string | null;
}

export interface ParsedNote {
  frontmatter: Record<string, unknown>;
  body: string;
  tags: string[];
  aliases: string[];
  links: string[];
  headings: string[];
  tasks: Task[];
}

const TASK = /^\s*(?:[-*+]|\d+[.)])\s+\[(.)\]\s+(.*)$/;
const DUE = [
  /📅\s*(\d{4}-\d{2}-\d{2})/u,
  /\[(?:due|vence|fecha)::\s*(\d{4}-\d{2}-\d{2})\s*\]/i,
  /(?:^|\s)@(\d{4}-\d{2}-\d{2})\b/,
];
const DATE_MARKERS = /\s*(?:[📅⏳🛫✅➕]\s*\d{4}-\d{2}-\d{2}|\[(?:due|vence|fecha|scheduled|created|completion)::[^\]]*\]|@\d{4}-\d{2}-\d{2}\b)/gu;

/** Markdown checkboxes outside code blocks, with due dates and their section. */
export const parseTasks = (text: string, noteDate: string | null): Task[] => {
  const tasks: Task[] = [];
  const lines = text.split("\n");
  let fence: string | null = null;
  let section: string | null = null;
  let start = 0;
  const front = FRONTMATTER.exec(text);
  if (front) start = front[0].split("\n").length - 1;
  for (let i = start; i < lines.length; i++) {
    const line = lines[i]!.replace(/\r$/, "");
    const f = /^\s*(```|~~~)/.exec(line);
    if (f) {
      fence = fence === null ? f[1]! : fence === f[1] ? null : fence;
      continue;
    }
    if (fence) continue;
    const h = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) {
      section = h[1]!.trim();
      continue;
    }
    const m = TASK.exec(line);
    if (!m) continue;
    const status = m[1]!;
    if (status === "-") continue; // cancelled
    const body = m[2]!;
    const due = DUE.map((r) => r.exec(body)?.[1]).find(Boolean) ?? noteDate;
    tasks.push({
      line: i,
      raw: lines[i]!,
      text: body.replace(DATE_MARKERS, "").trim(),
      done: status === "x" || status === "X",
      due: due ?? null,
      section,
    });
  }
  return tasks;
};

/** First paragraph under the first heading matching the pattern (e.g. "Siguiente paso"). */
export const sectionText = (body: string, heading: RegExp): string | null => {
  const lines = body.split("\n");
  const at = lines.findIndex((l) => /^#{1,6}\s/.test(l) && heading.test(l));
  if (at < 0) return null;
  const out: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (/^#{1,6}\s/.test(l)) break;
    if (!l.trim()) {
      if (out.length) break;
      continue;
    }
    out.push(l.trim());
  }
  return out.length ? out.join(" ") : null;
};

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const FENCED_CODE = /(^|\n)(```|~~~)[\s\S]*?(\n\2[^\n]*|$)/g;
const INLINE_CODE = /`[^`\n]*`/g;
const WIKILINK = /!?\[\[([^\]\n]+?)\]\]/g;
const MD_LINK = /\[[^\]\n]*\]\(([^)\s]+)\)/g;
const TAG = /(?:^|[\s(,])#([\p{L}\p{N}_\-/]+)/gu;
const HEADING = /^#{1,6}\s+(.+?)\s*#*\s*$/gm;

/** Split YAML frontmatter from the body. Malformed YAML is kept as body text. */
export const splitFrontmatter = (
  text: string,
): { frontmatter: Record<string, unknown>; body: string; raw: string | null } => {
  const match = FRONTMATTER.exec(text);
  if (!match) return { frontmatter: {}, body: text, raw: null };
  try {
    const value: unknown = parseYaml(match[1] ?? "");
    const frontmatter =
      value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
    return { frontmatter, body: text.slice(match[0].length), raw: match[1] ?? "" };
  } catch {
    return { frontmatter: {}, body: text, raw: null };
  }
};

const asStringList = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(asStringList);
  if (typeof value === "string")
    return value
      .split(/[,\s]+/)
      .map((item) => item.trim())
      .filter(Boolean);
  if (typeof value === "number") return [String(value)];
  return [];
};

const normalizeTag = (tag: string): string | null => {
  const clean = tag.replace(/^#/, "").replace(/\/+$/, "").trim();
  // Obsidian requires at least one non-numeric character in a tag.
  if (!clean || /^[\d/]+$/.test(clean)) return null;
  return clean;
};

/** Strip "#heading", "^block" and "|alias" parts from a link target. */
export const cleanLinkTarget = (raw: string): string | null => {
  let target = raw.split("|")[0] ?? "";
  target = target.split("#")[0] ?? "";
  target = target.split("^")[0] ?? "";
  target = target.trim();
  return target.length > 0 ? target : null;
};

export const parseNote = (text: string, noteDate: string | null = null): ParsedNote => {
  const { frontmatter, body } = splitFrontmatter(text);
  const prose = body.replace(FENCED_CODE, "\n").replace(INLINE_CODE, " ");

  const tags = new Set<string>();
  for (const tag of [
    ...asStringList(frontmatter["tags"]),
    ...asStringList(frontmatter["tag"]),
  ]) {
    const clean = normalizeTag(tag);
    if (clean) tags.add(clean);
  }
  const withoutHeadings = prose.replace(/^#{1,6}\s/gm, "");
  for (const match of withoutHeadings.matchAll(TAG)) {
    const clean = normalizeTag(match[1] ?? "");
    if (clean) tags.add(clean);
  }

  const links = new Set<string>();
  for (const match of prose.matchAll(WIKILINK)) {
    const target = cleanLinkTarget(match[1] ?? "");
    if (target) links.add(target);
  }
  for (const match of prose.matchAll(MD_LINK)) {
    const href = match[1] ?? "";
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) continue;
    let decoded = href;
    try {
      decoded = decodeURI(href);
    } catch {
      /* keep raw */
    }
    const target = cleanLinkTarget(decoded.replace(/^<|>$/g, ""));
    if (target) links.add(target);
  }
  // Frontmatter values like `proyecto: "[[Tienda]]"` are links too.
  for (const value of Object.values(frontmatter)) {
    for (const item of asStringList(typeof value === "string" ? [value] : value)) {
      for (const match of item.matchAll(WIKILINK)) {
        const target = cleanLinkTarget(match[1] ?? "");
        if (target) links.add(target);
      }
    }
  }

  const headings = [...prose.matchAll(HEADING)].map((m) => (m[1] ?? "").trim());
  const aliases = [
    ...asStringList(
      Array.isArray(frontmatter["aliases"])
        ? frontmatter["aliases"]
        : typeof frontmatter["aliases"] === "string"
          ? [frontmatter["aliases"]]
          : [],
    ),
  ];

  return {
    frontmatter,
    body,
    tasks: parseTasks(text, noteDate),
    tags: [...tags].sort((a, b) => a.localeCompare(b)),
    aliases,
    links: [...links],
    headings,
  };
};

/** Lowercase and remove accents so "canción" matches "cancion". */
export const fold = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/** Body text without Markdown syntax, for excerpts. Drops a leading H1 equal to the title. */
export const plainText = (body: string, title?: string): string => {
  let text = body.replace(FENCED_CODE, "\n");
  if (title) {
    const first = /^\s*#\s+(.+?)\s*$/m.exec(text);
    if (first && first.index === text.search(/\S/) && fold(first[1]!) === fold(title))
      text = text.slice(first.index + first[0].length);
  }
  return text
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/!?\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/!?\[\[([^\]]+)\]\]/g, (_m, t: string) => t.split("#")[0]!.split("/").pop()!.replace(/\.md$/, ""))
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, "")
    .replace(/^\s*([-*+]|\d+\.)\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-*:?\s*$/gm, "")
    .replace(/\|/g, " ")
    .replace(/(\*\*|__|~~|`)/g, "");
};

/** A short excerpt around the first query term found in the body. */
export const snippet = (body: string, terms: string[], width = 220, title?: string): string => {
  const flat = plainText(body, title).replace(/\s+/g, " ").trim();
  if (!flat) return "";
  const folded = fold(flat);
  let at = -1;
  for (const term of terms) {
    const index = folded.indexOf(fold(term));
    if (index >= 0 && (at < 0 || index < at)) at = index;
  }
  if (at < 0) return flat.length > width ? `${flat.slice(0, width)}…` : flat;
  const start = Math.max(0, at - Math.floor(width / 3));
  const end = Math.min(flat.length, start + width);
  return `${start > 0 ? "…" : ""}${flat.slice(start, end)}${end < flat.length ? "…" : ""}`;
};
