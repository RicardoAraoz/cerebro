import { promises as fs } from "node:fs";
import path from "node:path";
import MiniSearch from "minisearch";

import { fold, parseNote, snippet, type ParsedNote } from "./markdown.js";

export interface Note extends ParsedNote {
  vault: string;
  /** Path relative to the vault root, always with "/" separators. */
  path: string;
  title: string;
  mtimeMs: number;
  size: number;
}

export interface SearchHit {
  note: Note;
  score: number;
  excerpt: string;
}

export interface DailyNoteSettings {
  /** False when Obsidian has no daily-notes settings file for this vault. */
  configured: boolean;
  folder: string;
  format: string;
  template: string | null;
}

interface IndexedDoc {
  id: string;
  vault: string;
  path: string;
  folder: string;
  title: string;
  aliases: string;
  tags: string;
  headings: string;
  body: string;
}

export class VaultError extends Error {}

export interface Links {
  resolved: Note[];
  attachments: string[];
  broken: string[];
}

const SKIP_DIRS = new Set(["node_modules"]);
const MAX_NOTE_BYTES = 5 * 1024 * 1024;
const REFRESH_INTERVAL_MS = 1500;

const toPosix = (p: string): string => p.split(path.sep).join("/");
const stripMd = (p: string): string => p.replace(/\.md$/i, "");

const tokenize = (text: string): string[] =>
  fold(text)
    .split(/[^\p{L}\p{N}_]+/u)
    .filter((t) => t.length > 1);

/** Shared full-text index across every configured vault. */
export class Brain {
  readonly vaults = new Map<string, Vault>();
  private readonly index = new MiniSearch<IndexedDoc>({
    fields: ["title", "aliases", "tags", "headings", "body"],
    storeFields: ["vault", "path"],
    tokenize,
    processTerm: (term) => (term.length > 1 ? term : null),
    searchOptions: {
      boost: { title: 4, aliases: 3, tags: 2, headings: 1.5 },
      fuzzy: 0.2,
      prefix: true,
    },
  });

  constructor(
    configs: { name: string; root: string }[],
    readonly readOnly: boolean,
  ) {
    for (const config of configs) {
      this.vaults.set(config.name, new Vault(config.name, config.root, this.index));
    }
  }

  async refresh(): Promise<void> {
    await Promise.all([...this.vaults.values()].map((v) => v.refresh()));
  }

  vault(name?: string): Vault {
    if (name) {
      const found =
        this.vaults.get(name) ??
        [...this.vaults.values()].find((v) => fold(v.name) === fold(name));
      if (!found)
        throw new VaultError(
          `No existe el vault "${name}". Vaults disponibles: ${[...this.vaults.keys()].join(", ")}.`,
        );
      return found;
    }
    if (this.vaults.size === 1) return [...this.vaults.values()][0]!;
    throw new VaultError(
      `Hay varios vaults (${[...this.vaults.keys()].join(", ")}); indica cuál con el parámetro "vault".`,
    );
  }

  /** Vaults to read from: the named one, or all of them. */
  scope(name?: string): Vault[] {
    return name ? [this.vault(name)] : [...this.vaults.values()];
  }

  /** Find a note by path or title across the scoped vaults. */
  find(reference: string, vaultName?: string): Note {
    const matches = this.scope(vaultName).flatMap((v) => v.resolveAll(reference));
    if (matches.length === 1) return matches[0]!;
    if (matches.length === 0)
      throw new VaultError(
        `No encontré la nota "${reference}". Usa buscar_notas para localizarla.`,
      );
    throw new VaultError(
      `"${reference}" es ambiguo; coincide con: ${matches
        .slice(0, 8)
        .map((n) => `${n.vault}:${n.path}`)
        .join(", ")}. Usa la ruta completa o el parámetro "vault".`,
    );
  }

  search(
    query: string,
    options: { vault?: string; tag?: string; folder?: string; limit: number },
  ): SearchHit[] {
    const scope = new Set(this.scope(options.vault).map((v) => v.name));
    const tag = options.tag ? fold(options.tag.replace(/^#/, "")) : null;
    const folder = options.folder ? stripSlashes(options.folder) : null;
    const terms = tokenize(query);
    const results = this.index.search(query, {
      combineWith: terms.length > 1 ? "AND" : "OR",
      filter: (r) => scope.has(r["vault"] as string),
    });
    const fallback =
      results.length === 0 && terms.length > 1
        ? this.index.search(query, {
            combineWith: "OR",
            filter: (r) => scope.has(r["vault"] as string),
          })
        : results;
    const hits: SearchHit[] = [];
    for (const result of fallback) {
      const vault = this.vaults.get(result["vault"] as string);
      const note = vault?.notes.get(result["path"] as string);
      if (!note) continue;
      if (tag && !note.tags.some((t) => fold(t) === tag || fold(t).startsWith(`${tag}/`)))
        continue;
      if (folder && !note.path.startsWith(`${folder}/`)) continue;
      hits.push({ note, score: result.score, excerpt: snippet(note.body, terms, 220, note.title) });
      if (hits.length >= options.limit) break;
    }
    return hits;
  }
}

const stripSlashes = (p: string): string => toPosix(p).replace(/^\/+|\/+$/g, "");

export class Vault {
  readonly notes = new Map<string, Note>();
  private byName = new Map<string, Note[]>();
  private byPath = new Map<string, Note>();
  /** Resolved outgoing links per note; cleared whenever the vault changes. */
  private readonly linkCache = new Map<Note, Links>();
  /** Non-Markdown files (PDF, images, data…) that notes can link to. */
  attachments = new Set<string>();
  private attachmentsByKey = new Map<string, string[]>();
  private lastRefresh = 0;
  private dirty = true;
  private refreshing: Promise<void> | null = null;
  private realRoot: string | null = null;

  constructor(
    readonly name: string,
    readonly root: string,
    private readonly index: MiniSearch<IndexedDoc>,
  ) {}

  /** Re-scan the vault, reparsing only files whose size or mtime changed. */
  refresh(force = false): Promise<void> {
    if (this.refreshing) return this.refreshing;
    if (!force && Date.now() - this.lastRefresh < REFRESH_INTERVAL_MS) return Promise.resolve();
    // Only a scan that worked counts as recent: after a failure, the next call tries
    // again and reports the error instead of answering from an empty index.
    this.refreshing = this.scan()
      .then(() => {
        this.lastRefresh = Date.now();
      })
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  }

  private async scan(): Promise<void> {
    this.realRoot ??= await fs.realpath(this.root).catch(() => {
      throw new VaultError(`No puedo abrir la carpeta del vault "${this.name}": ${this.root}`);
    });
    const seen = new Set<string>();
    const files = new Set<string>();
    const walk = async (dir: string): Promise<void> => {
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch (error) {
        if (dir !== this.root) return;
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "EPERM" || code === "EACCES")
          throw new VaultError(
            `macOS no deja que Node lea el vault "${this.name}" (${this.root}). Da "Acceso total al disco" a ${process.execPath} en Ajustes del Sistema > Privacidad y seguridad, y vuelve a iniciar Cerebro.`,
          );
        throw new VaultError(`No puedo leer la carpeta del vault "${this.name}": ${this.root}`);
      }
      await Promise.all(
        entries.map(async (entry) => {
          if (entry.name.startsWith(".")) return;
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            if (!SKIP_DIRS.has(entry.name)) await walk(full);
            return;
          }
          if (!entry.isFile()) return;
          const rel = toPosix(path.relative(this.root, full));
          if (!/\.md$/i.test(entry.name)) {
            files.add(rel);
            return;
          }
          seen.add(rel);
          const stat = await fs.stat(full).catch(() => null);
          if (!stat || stat.size > MAX_NOTE_BYTES) return;
          const known = this.notes.get(rel);
          if (known && known.mtimeMs === stat.mtimeMs && known.size === stat.size) return;
          const text = await fs.readFile(full, "utf8").catch(() => null);
          if (text === null) return;
          this.store(rel, text, stat.mtimeMs, stat.size);
        }),
      );
    };
    await walk(this.root);
    for (const rel of [...this.notes.keys()]) {
      if (!seen.has(rel)) {
        this.notes.delete(rel);
        this.index.discard(this.docId(rel));
        this.dirty = true;
      }
    }
    if (files.size !== this.attachments.size || [...files].some((f) => !this.attachments.has(f))) {
      this.attachments = files;
      this.dirty = true;
    }
    if (this.dirty) this.rebuildNameIndex();
  }

  private docId(rel: string): string {
    return `${this.name}\u0000${rel}`;
  }

  private store(rel: string, text: string, mtimeMs: number, size: number): Note {
    const title = path.posix.basename(rel).replace(/\.md$/i, "");
    const parsed = parseNote(text, /^\d{4}-\d{2}-\d{2}$/.test(title) ? title : null);
    const note: Note = { ...parsed, vault: this.name, path: rel, title, mtimeMs, size };
    this.notes.set(rel, note);
    this.dirty = true;
    const doc: IndexedDoc = {
      id: this.docId(rel),
      vault: this.name,
      path: rel,
      folder: path.posix.dirname(rel),
      title,
      aliases: note.aliases.join(" "),
      tags: note.tags.join(" "),
      headings: note.headings.join(" "),
      body: note.body,
    };
    if (this.index.has(doc.id)) this.index.replace(doc);
    else this.index.add(doc);
    return note;
  }

  private rebuildNameIndex(): void {
    const byName = new Map<string, Note[]>();
    const add = (key: string, note: Note) => {
      const k = fold(key);
      const list = byName.get(k) ?? [];
      if (!list.includes(note)) list.push(note);
      byName.set(k, list);
    };
    const byPath = new Map<string, Note>();
    for (const note of this.notes.values()) {
      add(note.title, note);
      for (const alias of note.aliases) add(alias, note);
      byPath.set(fold(stripMd(note.path)), note);
    }
    const attachmentsByKey = new Map<string, string[]>();
    for (const file of this.attachments) {
      for (const key of [fold(file), fold(path.posix.basename(file))]) {
        const list = attachmentsByKey.get(key) ?? [];
        list.push(file);
        attachmentsByKey.set(key, list);
      }
    }
    this.byName = byName;
    this.byPath = byPath;
    this.attachmentsByKey = attachmentsByKey;
    this.linkCache.clear();
    this.dirty = false;
  }

  /** Every note a reference could mean: exact path, path without .md, title or alias. */
  resolveAll(reference: string): Note[] {
    const ref = stripSlashes(reference.trim());
    const exact = this.notes.get(ref) ?? this.notes.get(`${ref}.md`);
    if (exact) return [exact];
    const lowered = fold(stripMd(ref));
    const byPath = this.byPath.get(lowered);
    if (byPath) return [byPath];
    if (ref.includes("/")) {
      // "carpeta/Nota" may be a partial path suffix, as Obsidian allows.
      const suffix = [...this.notes.values()].filter((n) =>
        fold(stripMd(n.path)).endsWith(`/${lowered}`),
      );
      if (suffix.length > 0) return suffix;
    }
    return this.byName.get(fold(path.posix.basename(stripMd(ref)))) ?? [];
  }

  /** Resolve a link the way Obsidian does: prefer the shortest matching path. */
  resolveLink(target: string, from?: Note): Note | null {
    const candidates = this.resolveAll(target);
    if (candidates.length <= 1) return candidates[0] ?? null;
    if (from) {
      const dir = path.posix.dirname(from.path);
      const sibling = candidates.find((n) => path.posix.dirname(n.path) === dir);
      if (sibling) return sibling;
    }
    return [...candidates].sort((a, b) => a.path.length - b.path.length)[0] ?? null;
  }

  /** A link to a non-Markdown file, matched by vault path, path suffix or file name. */
  resolveAttachment(target: string, from?: Note): string | null {
    const ref = stripSlashes(target);
    if (this.attachments.has(ref)) return ref;
    if (from) {
      const relative = path.posix.normalize(path.posix.join(path.posix.dirname(from.path), ref));
      if (this.attachments.has(relative)) return relative;
    }
    const byKey = this.attachmentsByKey.get(fold(ref)) ?? this.attachmentsByKey.get(fold(path.posix.basename(ref)));
    if (!byKey?.length) return null;
    const suffix = byKey.find((f) => fold(f).endsWith(fold(ref)));
    return suffix ?? [...byKey].sort((a, b) => a.length - b.length)[0]!;
  }

  outgoing(note: Note): Links {
    const cached = this.linkCache.get(note);
    if (cached) return cached;
    const resolved: Note[] = [];
    const attachments: string[] = [];
    const broken: string[] = [];
    for (const target of note.links) {
      const hit = this.resolveLink(target, note);
      if (hit) {
        if (hit !== note && !resolved.includes(hit)) resolved.push(hit);
        continue;
      }
      const file = this.resolveAttachment(target, note);
      if (file) {
        if (!attachments.includes(file)) attachments.push(file);
      } else if (!broken.includes(target)) broken.push(target);
    }
    const result = { resolved, attachments, broken };
    this.linkCache.set(note, result);
    return result;
  }

  backlinks(note: Note): Note[] {
    const result: Note[] = [];
    for (const other of this.notes.values()) {
      if (other !== note && this.outgoing(other).resolved.includes(note)) result.push(other);
    }
    return result;
  }

  // ---------- writes ----------

  /** Turn a caller-supplied relative path into a safe absolute path inside the vault. */
  async safePath(relative: string): Promise<{ rel: string; abs: string }> {
    let rel = toPosix(relative.trim());
    if (!rel) throw new VaultError("La ruta está vacía.");
    if (path.isAbsolute(relative) || /^[a-zA-Z]:/.test(rel))
      throw new VaultError("Usa una ruta relativa al vault, no absoluta.");
    if (!/\.md$/i.test(rel)) rel = `${rel}.md`;
    const parts = rel.split("/");
    if (parts.some((p) => p === "" || p === "." || p === ".." || p.startsWith(".")))
      throw new VaultError(
        "Ruta no permitida: no puede contener '..', segmentos vacíos ni carpetas ocultas como .obsidian.",
      );
    if (parts.some((p) => /[\\:*?"<>|\u0000]/.test(p)))
      throw new VaultError('La ruta contiene caracteres no válidos (\\ : * ? " < > |).');
    const abs = path.resolve(this.root, ...parts);
    const root = path.resolve(this.root);
    if (!abs.startsWith(root + path.sep)) throw new VaultError("La ruta sale del vault.");
    // Follow symlinks on the deepest existing ancestor so a link can't escape the vault.
    this.realRoot ??= await fs.realpath(this.root);
    let probe = path.dirname(abs);
    while (probe.startsWith(root)) {
      const real = await fs.realpath(probe).catch(() => null);
      if (real) {
        if (real !== this.realRoot && !real.startsWith(this.realRoot + path.sep))
          throw new VaultError("La ruta apunta fuera del vault mediante un enlace simbólico.");
        break;
      }
      probe = path.dirname(probe);
    }
    return { rel: parts.join("/"), abs };
  }

  async write(rel: string, abs: string, text: string, mustNotExist: boolean): Promise<Note> {
    await fs.mkdir(path.dirname(abs), { recursive: true });
    if (mustNotExist) {
      const handle = await fs.open(abs, "wx").catch((error: NodeJS.ErrnoException) => {
        if (error.code === "EEXIST") throw new VaultError(`Ya existe una nota en "${rel}".`);
        throw error;
      });
      try {
        await handle.writeFile(text, "utf8");
      } finally {
        await handle.close();
      }
    } else {
      const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.${process.pid}.tmp`);
      await fs.writeFile(tmp, text, "utf8");
      await fs.rename(tmp, abs);
    }
    const stat = await fs.stat(abs);
    const note = this.store(rel, text, stat.mtimeMs, stat.size);
    this.rebuildNameIndex();
    return note;
  }

  /** Absolute path of a non-hidden file inside the vault (for serving attachments). */
  async safeFilePath(relative: string): Promise<string> {
    const rel = stripSlashes(relative);
    const parts = rel.split("/");
    if (!rel || parts.some((p) => p === "" || p === "." || p === ".." || p.startsWith(".")))
      throw new VaultError("Ruta de archivo no permitida.");
    const abs = path.resolve(this.root, ...parts);
    this.realRoot ??= await fs.realpath(this.root);
    const real = await fs.realpath(abs).catch(() => null);
    if (!real || !real.startsWith(this.realRoot + path.sep))
      throw new VaultError("El archivo no existe dentro del vault.");
    return real;
  }

  /** Check or uncheck one task, verifying it is still the same line first. */
  async setTaskDone(note: Note, line: number, raw: string, done: boolean): Promise<Note> {
    const { rel, abs } = await this.safePath(note.path);
    const text = await fs.readFile(abs, "utf8");
    const lines = text.split("\n");
    let at = lines[line] === raw ? line : -1;
    if (at < 0) {
      const same = lines.flatMap((l, i) => (l === raw ? [i] : []));
      if (same.length !== 1)
        throw new VaultError(`La tarea cambió en [[${note.title}]] desde que se leyó. Vuelve a cargar la lista.`);
      at = same[0]!;
    }
    lines[at] = lines[at]!.replace(/\[(.)\]/, done ? "[x]" : "[ ]");
    return this.write(rel, abs, lines.join("\n"), false);
  }

  async readText(note: Note): Promise<string> {
    const { abs } = await this.safePath(note.path);
    return fs.readFile(abs, "utf8");
  }

  // ---------- daily notes ----------

  async dailySettings(): Promise<DailyNoteSettings> {
    const defaults: DailyNoteSettings = {
      configured: false,
      folder: "",
      format: "YYYY-MM-DD",
      template: null,
    };
    try {
      const raw = await fs.readFile(path.join(this.root, ".obsidian", "daily-notes.json"), "utf8");
      const config = JSON.parse(raw) as Partial<Record<string, string>>;
      return {
        configured: true,
        folder: stripSlashes(config["folder"] ?? ""),
        format: config["format"]?.trim() || defaults.format,
        template: config["template"]?.trim() || null,
      };
    } catch {
      return defaults;
    }
  }

  async templateText(template: string | null): Promise<string | null> {
    if (!template) return null;
    const note = this.resolveAll(template)[0];
    if (!note) return null;
    return this.readText(note).catch(() => null);
  }
}

const MONTHS = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];
const DAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

/** Format a date with the subset of moment.js tokens Obsidian users commonly use. */
export const formatDate = (date: Date, format: string): string => {
  const pad = (n: number) => String(n).padStart(2, "0");
  const tokens: Record<string, () => string> = {
    YYYY: () => String(date.getFullYear()),
    YY: () => String(date.getFullYear()).slice(-2),
    MMMM: () => MONTHS[date.getMonth()]!,
    MMM: () => MONTHS[date.getMonth()]!.slice(0, 3),
    MM: () => pad(date.getMonth() + 1),
    M: () => String(date.getMonth() + 1),
    DD: () => pad(date.getDate()),
    D: () => String(date.getDate()),
    dddd: () => DAYS[date.getDay()]!,
    ddd: () => DAYS[date.getDay()]!.slice(0, 3),
  };
  return format.replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd/g, (match, literal) =>
    literal !== undefined ? literal : tokens[match]!(),
  );
};

export const parseDay = (value?: string): Date => {
  const now = new Date();
  if (!value || /^hoy$|^today$/i.test(value.trim())) return now;
  const v = value.trim().toLowerCase();
  if (v === "ayer" || v === "yesterday") return new Date(now.getTime() - 86_400_000);
  if (v === "mañana" || v === "manana" || v === "tomorrow")
    return new Date(now.getTime() + 86_400_000);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) throw new VaultError('Usa la fecha en formato AAAA-MM-DD, o "hoy", "ayer" o "mañana".');
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (date.getMonth() !== Number(m[2]) - 1) throw new VaultError(`La fecha ${value} no existe.`);
  return date;
};
