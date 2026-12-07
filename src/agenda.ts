import path from "node:path";

import { fold, sectionText, type Task } from "./markdown.js";
import type { Brain, Note } from "./vault.js";

export interface TaskRef extends Task {
  id: string;
  vault: string;
  path: string;
  title: string;
  mtimeMs: number;
}

export interface Project {
  id: string;
  vault: string;
  path: string;
  title: string;
  area: string | null;
  priority: string | null;
  status: string | null;
  reviewed: string | null;
  next: string | null;
  openTasks: number;
  mtimeMs: number;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Local calendar date as AAAA-MM-DD, offset by a number of days. */
export const isoDay = (offsetDays = 0, from = new Date()): string => {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offsetDays);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Templates hold placeholder checkboxes, not real tasks. */
const isTemplate = (n: Note) => n.path.split("/").slice(0, -1).some((s) => /plantilla|template/i.test(s));

export const listTasks = (
  brain: Brain,
  options: { vault?: string; state?: "abiertas" | "hechas" | "todas"; until?: string } = {},
): TaskRef[] => {
  const state = options.state ?? "abiertas";
  const out: TaskRef[] = [];
  for (const v of brain.scope(options.vault)) {
    for (const n of v.notes.values()) {
      if (isTemplate(n)) continue;
      for (const t of n.tasks) {
        if (state === "abiertas" && t.done) continue;
        if (state === "hechas" && !t.done) continue;
        if (options.until && (!t.due || t.due > options.until)) continue;
        out.push({ ...t, id: `${v.name}:${n.path}:${t.line}`, vault: v.name, path: n.path, title: n.title, mtimeMs: n.mtimeMs });
      }
    }
  }
  // Dated tasks first, earliest due first; then undated by most recently edited note.
  return out.sort((a, b) => {
    if (a.due && b.due) return a.due.localeCompare(b.due) || a.title.localeCompare(b.title) || a.line - b.line;
    if (a.due) return -1;
    if (b.due) return 1;
    return b.mtimeMs - a.mtimeMs || a.title.localeCompare(b.title) || a.line - b.line;
  });
};

export const taskCounts = (brain: Brain) => {
  const open = listTasks(brain);
  const today = isoDay();
  const week = isoDay(7);
  return {
    hoy: open.filter((t) => t.due && t.due <= today).length,
    agenda: open.filter((t) => t.due && t.due >= today && t.due <= week).length,
    tareas: open.length,
  };
};

const field = (fm: Record<string, unknown>, ...keys: string[]): string | null => {
  for (const k of keys) {
    const v = fm[k];
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (typeof v === "string" || typeof v === "number") return String(v).trim() || null;
  }
  return null;
};

const PRIORITY_RANK = (p: string | null) => {
  const f = fold(p ?? "");
  if (/principal|alta|high|urgente/.test(f)) return 0;
  if (/media|medium|normal/.test(f)) return 1;
  if (!f) return 2;
  return 3;
};

/**
 * Projects: notes with `tipo: proyecto` (or `type: project`), notes inside a "Proyectos" folder
 * other than the folder's own index, and a vault's "Ficha del proyecto".
 */
export const listProjects = (brain: Brain, vault?: string): Project[] => {
  const out: Project[] = [];
  for (const v of brain.scope(vault)) {
    for (const n of v.notes.values()) {
      if (isTemplate(n)) continue;
      const tipo = fold(field(n.frontmatter, "tipo", "type") ?? "");
      const folders = n.path.split("/").slice(0, -1);
      const inFolder = folders.some((f) => /proyecto|project/i.test(f));
      const isIndex = fold(n.title) === fold(path.posix.basename(path.posix.dirname(n.path)).replace(/^\d+\s*/, ""));
      const isCard = fold(n.title) === "ficha del proyecto";
      const tagged = /proyecto|project/.test(tipo);
      if (!(tagged || isCard || (inFolder && !isIndex && !tipo))) continue;
      const open = n.tasks.filter((t) => !t.done);
      const next =
        sectionText(n.body, /siguiente|pr[oó]xim[oa]|next step/i) ??
        (open[0] ? open[0].text : null);
      out.push({
        id: `${v.name}:${n.path}`,
        vault: v.name,
        path: n.path,
        title: isCard ? v.name : n.title,
        area: field(n.frontmatter, "area", "área"),
        priority: field(n.frontmatter, "prioridad_usuario", "prioridad", "priority"),
        status: field(n.frontmatter, "estado", "status"),
        reviewed: field(n.frontmatter, "revisado", "actualizado", "updated"),
        next: next && next.length > 260 ? `${next.slice(0, 257)}…` : next,
        openTasks: open.length,
        mtimeMs: n.mtimeMs,
      });
    }
  }
  return out.sort((a, b) => PRIORITY_RANK(a.priority) - PRIORITY_RANK(b.priority) || b.mtimeMs - a.mtimeMs);
};
