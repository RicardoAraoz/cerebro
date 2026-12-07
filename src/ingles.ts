// English names and descriptions for the MCP tools (--idioma en). The tools behave the same:
// arguments are translated back to the Spanish ones before the handler runs, and results stay in Spanish.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

export const INSTRUCTIONS_EN = `You are the gateway to the user's second brain: their Obsidian vaults (Markdown notes).
- Before working in a vault, call list_vaults. If a vault has AGENTS.md, read it with read_note and follow its rules: where to capture, which notes to read first and what not to edit by hand. Those rules override these.
- Before answering about projects, people, decisions or anything the user may have written down, search with search_notes and read the relevant notes.
- When citing information, name the note as [[Title]] so the user can open it.
- For quick captures (ideas, to-dos, "write down that…") use the place the vault's AGENTS.md says (for example an inbox). If it says nothing and the vault has daily notes configured, use daily_note with append. If neither exists, ask where to save it.
- For to-dos, dates and projects use list_tasks and list_projects: they read every "- [ ]" and the project notes of the vaults. To close a to-do use complete_task.
- Use [[...]] links to existing notes when you write, so knowledge stays connected.
- Do not rewrite long notes whole: use append_to_note or edit_note with targeted changes. Ask before large changes.
- Tool results are in Spanish (for example "Sin resultados" means no results). Answer in the user's language.`;

const VAULT = "Vault name. Optional if there is only one; for reads, all vaults are used when omitted.";
const DAYS: Record<string, string> = { today: "hoy", tomorrow: "mañana", yesterday: "ayer" };
const day = (v: unknown) => (typeof v === "string" ? (DAYS[v.trim().toLowerCase()] ?? v) : v);

interface Param {
  name: string;
  describe?: string;
  /** A schema to use instead of the Spanish one (for enums whose values are words). */
  schema?: z.ZodType;
  /** Turns the English value into the one the handler expects. */
  value?: (v: unknown) => unknown;
}
interface ToolText {
  name: string;
  title: string;
  description: string;
  params?: Record<string, Param>;
}

export const TOOLS_EN: Record<string, ToolText> = {
  listar_vaults: {
    name: "list_vaults",
    title: "List vaults",
    description: "Shows the connected vaults, how many notes each one has and whether it can be written to.",
  },
  buscar_notas: {
    name: "search_notes",
    title: "Search notes",
    description:
      "Full-text search over titles, aliases, tags, headings and content. Ignores accents and case, tolerates typos and matches prefixes.",
    params: {
      consulta: { name: "query", describe: "Words to search for." },
      vault: { name: "vault", describe: VAULT },
      etiqueta: { name: "tag", describe: "Filter by tag (includes sub-tags)." },
      carpeta: { name: "folder", describe: "Filter by folder, relative to the vault." },
      limite: { name: "limit" },
    },
  },
  leer_nota: {
    name: "read_note",
    title: "Read note",
    description:
      "Reads a whole note by path or title, with its metadata, outgoing links, broken links and backlinks (notes that link to it).",
    params: {
      nota: { name: "note", describe: "Relative path (e.g. Projects/Store.md) or title." },
      vault: { name: "vault", describe: VAULT },
    },
  },
  notas_relacionadas: {
    name: "related_notes",
    title: "Related notes",
    description: "Finds notes connected to a note: direct links both ways, shared links and shared tags.",
    params: {
      nota: { name: "note", describe: "Relative path or title." },
      vault: { name: "vault", describe: VAULT },
      limite: { name: "limit" },
    },
  },
  notas_recientes: {
    name: "recent_notes",
    title: "Recent notes",
    description: "Lists the notes changed in the last days, newest first.",
    params: {
      dias: { name: "days" },
      vault: { name: "vault", describe: VAULT },
      limite: { name: "limit" },
    },
  },
  listar_etiquetas: {
    name: "list_tags",
    title: "List tags",
    description: "Lists every tag with how many notes use it.",
    params: { vault: { name: "vault", describe: VAULT } },
  },
  listar_carpeta: {
    name: "list_folder",
    title: "List folder",
    description: "Shows the subfolders and notes of a vault folder, to understand its structure.",
    params: {
      carpeta: { name: "folder", describe: "Folder relative to the vault; empty for the root." },
      vault: { name: "vault", describe: VAULT },
    },
  },
  listar_tareas: {
    name: "list_tasks",
    title: "List tasks",
    description:
      'Lists the to-dos ("- [ ]") of every note, leaving out templates. First those with a date (📅 YYYY-MM-DD, [due:: YYYY-MM-DD], @YYYY-MM-DD or a daily note\'s date), then the rest by most recent note.',
    params: {
      estado: {
        name: "status",
        schema: z.enum(["open", "done", "all"]).default("open"),
        value: (v) => ({ open: "abiertas", done: "hechas", all: "todas" })[v as string] ?? v,
      },
      hasta: {
        name: "until",
        describe: 'Only those due up to this date: YYYY-MM-DD, "today" or "tomorrow".',
        value: day,
      },
      vault: { name: "vault", describe: VAULT },
      limite: { name: "limit" },
    },
  },
  listar_proyectos: {
    name: "list_projects",
    title: "List projects",
    description:
      "Lists the projects (notes with type: proyecto, notes in the projects folder and each vault's project page) with their priority, next step and open to-dos.",
    params: { vault: { name: "vault", describe: VAULT } },
  },
  marcar_tarea: {
    name: "complete_task",
    title: "Complete task",
    description:
      "Marks a to-do as done (or reopens it). Finds the task by its note and a piece of its text that is unique in that note.",
    params: {
      nota: { name: "note", describe: "Relative path or title." },
      texto: { name: "text", describe: "Piece of the task's text." },
      hecha: { name: "done" },
      vault: { name: "vault", describe: VAULT },
    },
  },
  crear_nota: {
    name: "create_note",
    title: "Create note",
    description: "Creates a new note. Never overwrites: fails if it already exists. Creates missing folders.",
    params: {
      ruta: { name: "path", describe: "Relative path, e.g. Ideas/Voice assistant.md" },
      contenido: { name: "content", describe: "Markdown body. Use [[links]] to existing notes." },
      etiquetas: { name: "tags" },
      propiedades: { name: "properties", describe: "Extra frontmatter properties (e.g. status, date)." },
      vault: { name: "vault", describe: VAULT },
    },
  },
  anexar_a_nota: {
    name: "append_to_note",
    title: "Append to note",
    description:
      "Adds text at the end of an existing note, or at the end of a heading's section (creating the heading if missing).",
    params: {
      nota: { name: "note", describe: "Relative path or title." },
      texto: { name: "text" },
      bajo_encabezado: { name: "under_heading", describe: 'Target heading, e.g. "To-dos".' },
      vault: { name: "vault", describe: VAULT },
    },
  },
  editar_nota: {
    name: "edit_note",
    title: "Edit note",
    description:
      "Replaces an exact piece of a note with another. The piece must appear exactly once; read the note first to copy it as is.",
    params: {
      nota: { name: "note", describe: "Relative path or title." },
      texto_actual: { name: "old_text" },
      texto_nuevo: { name: "new_text" },
      vault: { name: "vault", describe: VAULT },
    },
  },
  nota_diaria: {
    name: "daily_note",
    title: "Daily note",
    description:
      "Reads the daily note (using the folder, format and template set in Obsidian). With 'append', adds text and creates the note if missing. If the vault has no daily notes configured, creates nothing without the force parameter.",
    params: {
      fecha: { name: "date", describe: 'YYYY-MM-DD, "today", "yesterday" or "tomorrow". Defaults to today.', value: day },
      anexar: { name: "append", describe: "Text to add, e.g. '- [ ] Call Laura'." },
      bajo_encabezado: { name: "under_heading" },
      forzar: { name: "force", describe: "Create the note at the root even if Obsidian has no daily notes configured." },
      vault: { name: "vault", describe: VAULT },
    },
  },
};

type Spec = { title?: string; description?: string; inputSchema?: Record<string, z.ZodType>; [k: string]: unknown };
type Callback = (args: Record<string, unknown>, extra: unknown) => unknown;

/** A registerTool that publishes the English name, texts and argument names. */
export const englishRegister = (server: McpServer): McpServer["registerTool"] =>
  ((name: string, spec: Spec, callback: Callback) => {
    const text = TOOLS_EN[name];
    if (!text) throw new Error(`Falta la traducción de la herramienta ${name}`);
    const shape: Record<string, z.ZodType> = {};
    const back: Record<string, [string, Param]> = {};
    for (const [key, schema] of Object.entries(spec.inputSchema ?? {})) {
      const param = text.params?.[key];
      if (!param) throw new Error(`Falta la traducción del parámetro ${name}.${key}`);
      const base = param.schema ?? schema;
      shape[param.name] = param.describe ? base.describe(param.describe) : base;
      back[param.name] = [key, param];
    }
    return server.registerTool(
      text.name,
      { ...spec, title: text.title, description: text.description, inputSchema: shape } as never,
      ((args: Record<string, unknown>, extra: unknown) => {
        const spanish: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(args ?? {})) {
          const entry = back[key];
          if (entry) spanish[entry[0]] = entry[1].value ? entry[1].value(value) : value;
        }
        return callback(spanish, extra);
      }) as never,
    );
  }) as unknown as McpServer["registerTool"];
