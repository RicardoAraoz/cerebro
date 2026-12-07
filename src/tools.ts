import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { stringify as toYaml } from "yaml";
import { z } from "zod";

import { isoDay, listProjects, listTasks } from "./agenda.js";
import { INSTRUCTIONS_EN, englishRegister } from "./ingles.js";
import { fold } from "./markdown.js";
import { Brain, VaultError, formatDate, parseDay, type Note, type Vault } from "./vault.js";

const MAX_CONTENT_CHARS = 60_000;

export const INSTRUCTIONS = `Eres el acceso al segundo cerebro del usuario: sus vaults de Obsidian (notas en Markdown).
- Antes de trabajar en un vault, llama a listar_vaults. Si un vault tiene AGENTS.md, léelo con leer_nota y sigue sus reglas: dónde capturar, qué notas leer primero y qué no editar a mano. Esas reglas mandan sobre las de aquí.
- Antes de responder sobre proyectos, personas, decisiones o cualquier cosa que el usuario pueda haber anotado, busca con buscar_notas y lee las notas relevantes.
- Al citar información, nombra la nota como [[Título]] para que el usuario pueda abrirla.
- Para capturas rápidas (ideas, pendientes, "anota que…") usa el lugar que indique el AGENTS.md del vault (por ejemplo una bandeja). Si no indica nada y el vault tiene notas diarias configuradas, usa nota_diaria con anexar. Si no hay ninguna de las dos cosas, pregunta dónde guardarlo.
- Para pendientes, fechas y proyectos usa listar_tareas y listar_proyectos: leen todos los "- [ ]" y las notas de proyecto de los vaults. Para cerrar un pendiente usa marcar_tarea.
- Usa enlaces [[...]] a notas existentes cuando escribas, para que el conocimiento quede conectado.
- No reescribas notas largas completas: usa anexar_a_nota o editar_nota con cambios puntuales. Pide confirmación antes de cambios grandes.`;

type Text = { content: { type: "text"; text: string }[]; isError?: boolean };

const ok = (text: string): Text => ({ content: [{ type: "text", text }] });

const handle =
  <A>(brain: Brain, run: (args: A) => Promise<string>) =>
  async (args: A): Promise<Text> => {
    try {
      await brain.refresh();
      return ok(await run(args));
    } catch (error) {
      const message =
        error instanceof VaultError
          ? error.message
          : `Error inesperado: ${error instanceof Error ? error.message : String(error)}`;
      return { content: [{ type: "text", text: message }], isError: true };
    }
  };

const ref = (note: Note, multi: boolean) =>
  `${multi ? `${note.vault}:` : ""}${note.path}`;

const ago = (mtimeMs: number): string => {
  const minutes = Math.round((Date.now() - mtimeMs) / 60_000);
  if (minutes < 1) return "justo ahora";
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.round(hours / 24);
  return `hace ${days} día${days === 1 ? "" : "s"}`;
};

const truncate = (text: string): string =>
  text.length > MAX_CONTENT_CHARS
    ? `${text.slice(0, MAX_CONTENT_CHARS)}\n\n[… nota recortada: ${text.length - MAX_CONTENT_CHARS} caracteres más]`
    : text;

const requireWritable = (brain: Brain) => {
  if (brain.readOnly)
    throw new VaultError(
      "El servidor está en modo solo lectura (--solo-lectura); no puedo modificar notas.",
    );
};

/** Insert text at the end of a heading's section, or append a new section. */
export const insertUnderHeading = (text: string, heading: string, addition: string): string => {
  const lines = text.split("\n");
  const wanted = fold(heading.replace(/^#+\s*/, "").trim());
  let start = -1;
  let level = 0;
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^(```|~~~)/.test(line)) inFence = !inFence;
    if (inFence) continue;
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!m) continue;
    if (start < 0 && fold(m[2]!) === wanted) {
      start = i;
      level = m[1]!.length;
      continue;
    }
    if (start >= 0 && m[1]!.length <= level) {
      let end = i;
      while (end > start + 1 && lines[end - 1]!.trim() === "") end--;
      lines.splice(end, i - end, addition, "");
      return lines.join("\n");
    }
  }
  if (start >= 0) return `${text.replace(/\s*$/, "")}\n${addition}\n`;
  return `${text.replace(/\s*$/, "")}\n\n## ${heading.replace(/^#+\s*/, "")}\n${addition}\n`;
};

export const appendText = (text: string, addition: string): string =>
  text.trim() === "" ? `${addition}\n` : `${text.replace(/\s*$/, "")}\n${addition}\n`;

export type Language = "es" | "en";

export const createServer = (brain: Brain, version: string, language: Language = "es"): McpServer => {
  const server = new McpServer(
    { name: "cerebro", version },
    { instructions: language === "en" ? INSTRUCTIONS_EN : INSTRUCTIONS },
  );
  const register: McpServer["registerTool"] =
    language === "en" ? englishRegister(server) : server.registerTool.bind(server);
  const multi = () => brain.vaults.size > 1;
  const vaultParam = z
    .string()
    .optional()
    .describe("Nombre del vault. Opcional si solo hay uno; en lecturas, si se omite se usan todos.");

  register(
    "listar_vaults",
    {
      title: "Listar vaults",
      description: "Muestra los vaults conectados, cuántas notas tiene cada uno y si se puede escribir.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    handle(brain, async () => {
      const lines = [];
      for (const vault of brain.vaults.values()) {
        const daily = await vault.dailySettings();
        const agents = vault.notes.get("AGENTS.md");
        lines.push(
          [
            `- ${vault.name}: ${vault.notes.size} notas y ${vault.attachments.size} adjuntos · ${vault.root}`,
            agents
              ? "  Tiene AGENTS.md con reglas para asistentes: léelo antes de escribir."
              : "  Sin AGENTS.md.",
            daily.configured
              ? `  Notas diarias en "${daily.folder || "(raíz)"}" con formato ${daily.format}.`
              : "  Sin notas diarias configuradas en Obsidian.",
          ].join("\n"),
        );
      }
      return `${lines.join("\n")}\nModo: ${brain.readOnly ? "solo lectura" : "lectura y escritura"}`;
    }),
  );

  register(
    "buscar_notas",
    {
      title: "Buscar notas",
      description:
        "Búsqueda de texto completo en títulos, alias, etiquetas, encabezados y contenido. Ignora acentos y mayúsculas, tolera errores de dedo y busca por prefijo.",
      inputSchema: {
        consulta: z.string().min(1).describe("Palabras a buscar."),
        vault: vaultParam,
        etiqueta: z.string().optional().describe("Filtra por etiqueta (incluye sub-etiquetas)."),
        carpeta: z.string().optional().describe("Filtra por carpeta, relativa al vault."),
        limite: z.number().int().min(1).max(50).default(10),
      },
      annotations: { readOnlyHint: true },
    },
    handle(brain, async ({ consulta, vault, etiqueta, carpeta, limite }) => {
      const hits = brain.search(consulta, { vault, tag: etiqueta, folder: carpeta, limit: limite });
      if (hits.length === 0) return `Sin resultados para "${consulta}".`;
      return hits
        .map(({ note, excerpt }, i) => {
          const tags = note.tags.length ? ` · #${note.tags.join(" #")}` : "";
          return `${i + 1}. [[${note.title}]] — ${ref(note, multi())} · ${ago(note.mtimeMs)}${tags}\n   ${excerpt}`;
        })
        .join("\n");
    }),
  );

  register(
    "leer_nota",
    {
      title: "Leer nota",
      description:
        "Lee una nota completa por ruta o título, con sus metadatos, enlaces salientes, enlaces rotos y backlinks (notas que la enlazan).",
      inputSchema: {
        nota: z.string().min(1).describe("Ruta relativa (p. ej. Proyectos/Tienda.md) o título."),
        vault: vaultParam,
      },
      annotations: { readOnlyHint: true },
    },
    handle(brain, async ({ nota, vault }) => {
      const note = brain.find(nota, vault);
      const v = brain.vault(note.vault);
      const text = await v.readText(note);
      const { resolved, attachments, broken } = v.outgoing(note);
      const back = v.backlinks(note);
      const meta = [
        `# ${note.title}`,
        `Ruta: ${ref(note, multi())} · modificada ${ago(note.mtimeMs)}`,
        note.tags.length ? `Etiquetas: #${note.tags.join(" #")}` : null,
        note.aliases.length ? `Alias: ${note.aliases.join(", ")}` : null,
        resolved.length ? `Enlaza a: ${resolved.map((n) => `[[${n.title}]]`).join(", ")}` : null,
        attachments.length
          ? `Adjuntos enlazados (${attachments.length}): ${attachments.slice(0, 15).join(", ")}${attachments.length > 15 ? ", …" : ""}`
          : null,
        broken.length ? `Enlaces sin destino: ${broken.map((t) => `[[${t}]]`).join(", ")}` : null,
        back.length ? `La enlazan: ${back.map((n) => `[[${n.title}]]`).join(", ")}` : "Ninguna nota la enlaza.",
      ].filter(Boolean);
      return `${meta.join("\n")}\n\n---\n${truncate(text)}`;
    }),
  );

  register(
    "notas_relacionadas",
    {
      title: "Notas relacionadas",
      description:
        "Encuentra notas conectadas a una nota: enlaces directos en ambos sentidos, enlaces en común y etiquetas en común.",
      inputSchema: {
        nota: z.string().min(1),
        vault: vaultParam,
        limite: z.number().int().min(1).max(50).default(10),
      },
      annotations: { readOnlyHint: true },
    },
    handle(brain, async ({ nota, vault, limite }) => {
      const note = brain.find(nota, vault);
      const v = brain.vault(note.vault);
      const scores = new Map<Note, { score: number; why: Set<string> }>();
      const bump = (other: Note, points: number, why: string) => {
        if (other === note) return;
        const entry = scores.get(other) ?? { score: 0, why: new Set<string>() };
        entry.score += points;
        entry.why.add(why);
        scores.set(other, entry);
      };
      const out = v.outgoing(note).resolved;
      for (const other of out) bump(other, 3, "la enlaza esta nota");
      for (const other of v.backlinks(note)) bump(other, 3, "enlaza a esta nota");
      const outSet = new Set(out);
      const tagSet = new Set(note.tags.map(fold));
      for (const other of v.notes.values()) {
        if (other === note) continue;
        const shared = v.outgoing(other).resolved.filter((n) => outSet.has(n));
        if (shared.length)
          bump(other, shared.length, `enlaces en común: ${shared.map((n) => n.title).join(", ")}`);
        const tags = other.tags.filter((t) => tagSet.has(fold(t)));
        if (tags.length) bump(other, tags.length, `etiquetas en común: #${tags.join(" #")}`);
      }
      const ranked = [...scores.entries()].sort((a, b) => b[1].score - a[1].score).slice(0, limite);
      if (ranked.length === 0) return `[[${note.title}]] no tiene conexiones todavía.`;
      return ranked
        .map(([other, { why }], i) => `${i + 1}. [[${other.title}]] — ${[...why].join("; ")}`)
        .join("\n");
    }),
  );

  register(
    "notas_recientes",
    {
      title: "Notas recientes",
      description: "Lista las notas modificadas en los últimos días, de la más reciente a la más antigua.",
      inputSchema: {
        dias: z.number().min(0.01).max(3650).default(7),
        vault: vaultParam,
        limite: z.number().int().min(1).max(100).default(20),
      },
      annotations: { readOnlyHint: true },
    },
    handle(brain, async ({ dias, vault, limite }) => {
      const since = Date.now() - dias * 86_400_000;
      const notes = brain
        .scope(vault)
        .flatMap((v) => [...v.notes.values()])
        .filter((n) => n.mtimeMs >= since)
        .sort((a, b) => b.mtimeMs - a.mtimeMs)
        .slice(0, limite);
      if (notes.length === 0) return `Ninguna nota cambió en los últimos ${dias} días.`;
      return notes.map((n) => `- [[${n.title}]] — ${ref(n, multi())} · ${ago(n.mtimeMs)}`).join("\n");
    }),
  );

  register(
    "listar_etiquetas",
    {
      title: "Listar etiquetas",
      description: "Lista todas las etiquetas con cuántas notas usan cada una.",
      inputSchema: { vault: vaultParam },
      annotations: { readOnlyHint: true },
    },
    handle(brain, async ({ vault }) => {
      const counts = new Map<string, number>();
      for (const v of brain.scope(vault))
        for (const n of v.notes.values())
          for (const t of n.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
      if (counts.size === 0) return "No hay etiquetas.";
      return [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([t, c]) => `#${t} (${c})`)
        .join("\n");
    }),
  );

  register(
    "listar_carpeta",
    {
      title: "Listar carpeta",
      description: "Muestra las subcarpetas y notas de una carpeta del vault, para entender su estructura.",
      inputSchema: {
        carpeta: z.string().default("").describe("Carpeta relativa al vault; vacío para la raíz."),
        vault: vaultParam,
      },
      annotations: { readOnlyHint: true },
    },
    handle(brain, async ({ carpeta, vault }) => {
      const v = brain.vault(vault);
      const base = carpeta.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
      const prefix = base ? `${base}/` : "";
      const folders = new Map<string, number>();
      const notes: Note[] = [];
      for (const n of v.notes.values()) {
        if (!n.path.startsWith(prefix)) continue;
        const rest = n.path.slice(prefix.length);
        const slash = rest.indexOf("/");
        if (slash < 0) notes.push(n);
        else {
          const name = rest.slice(0, slash);
          folders.set(name, (folders.get(name) ?? 0) + 1);
        }
      }
      if (folders.size === 0 && notes.length === 0)
        return `La carpeta "${base || "(raíz)"}" no tiene notas.`;
      const out = [`${v.name}/${base}`];
      for (const [name, count] of [...folders.entries()].sort((a, b) => a[0].localeCompare(b[0])))
        out.push(`  📁 ${name}/ (${count} notas)`);
      for (const n of notes.sort((a, b) => a.title.localeCompare(b.title)))
        out.push(`  📄 ${n.title}`);
      return out.join("\n");
    }),
  );

  register(
    "listar_tareas",
    {
      title: "Listar tareas",
      description:
        'Lista los pendientes ("- [ ]") de todas las notas, sin las plantillas. Primero los que tienen fecha (📅 AAAA-MM-DD, [due:: AAAA-MM-DD], @AAAA-MM-DD o la fecha de una nota diaria), luego el resto por nota más reciente.',
      inputSchema: {
        estado: z.enum(["abiertas", "hechas", "todas"]).default("abiertas"),
        hasta: z.string().optional().describe('Solo las que vencen hasta esta fecha: AAAA-MM-DD, "hoy" o "mañana".'),
        vault: vaultParam,
        limite: z.number().int().min(1).max(200).default(50),
      },
      annotations: { readOnlyHint: true },
    },
    handle(brain, async ({ estado, hasta, vault, limite }) => {
      const until = hasta ? isoDay(0, parseDay(hasta)) : undefined;
      const tasks = listTasks(brain, { vault, state: estado, until });
      if (tasks.length === 0) return until ? `No hay pendientes con fecha hasta ${until}.` : "No hay pendientes.";
      const today = isoDay();
      const lines = tasks.slice(0, limite).map((t) => {
        const due = t.due ? (t.due < today ? ` · venció ${t.due}` : t.due === today ? " · vence hoy" : ` · vence ${t.due}`) : "";
        return `- [${t.done ? "x" : " "}] ${t.text} — [[${t.title}]]${t.section ? ` › ${t.section}` : ""}${due}`;
      });
      const more = tasks.length > limite ? `\n… y ${tasks.length - limite} más.` : "";
      const label = estado === "hechas" ? (tasks.length === 1 ? "hecha" : "hechas") : tasks.length === 1 ? "pendiente" : "pendientes";
      return `${tasks.length} ${label}:\n${lines.join("\n")}${more}`;
    }),
  );

  register(
    "listar_proyectos",
    {
      title: "Listar proyectos",
      description:
        "Lista los proyectos (notas con tipo: proyecto, notas en la carpeta de proyectos y la ficha de cada vault) con su prioridad, siguiente paso y pendientes abiertos.",
      inputSchema: { vault: vaultParam },
      annotations: { readOnlyHint: true },
    },
    handle(brain, async ({ vault }) => {
      const projects = listProjects(brain, vault);
      if (projects.length === 0) return "No encontré notas de proyecto.";
      return projects
        .map((p) => {
          const meta = [p.priority && `prioridad: ${p.priority}`, p.status && `estado: ${p.status}`, p.openTasks && `${p.openTasks} ${p.openTasks === 1 ? "pendiente" : "pendientes"}`]
            .filter(Boolean)
            .join(", ");
          return `- [[${p.title === p.vault ? "Ficha del proyecto" : p.title}]] (${p.vault})${meta ? ` — ${meta}` : ""}${p.next ? `\n  Siguiente: ${p.next}` : ""}`;
        })
        .join("\n");
    }),
  );

  // ---------- writing ----------

  register(
    "marcar_tarea",
    {
      title: "Marcar tarea",
      description:
        "Marca un pendiente como hecho (o lo reabre). Identifica la tarea por su nota y un fragmento de su texto que sea único en esa nota.",
      inputSchema: {
        nota: z.string().min(1),
        texto: z.string().min(1).describe("Fragmento del texto de la tarea."),
        hecha: z.boolean().default(true),
        vault: vaultParam,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    handle(brain, async ({ nota, texto, hecha, vault }) => {
      requireWritable(brain);
      const note = brain.find(nota, vault);
      const wanted = fold(texto);
      const matches = note.tasks.filter((t) => fold(t.raw).includes(wanted));
      if (matches.length === 0) throw new VaultError(`No encontré un pendiente con "${texto}" en [[${note.title}]].`);
      if (matches.length > 1)
        throw new VaultError(`"${texto}" coincide con ${matches.length} pendientes en [[${note.title}]]; usa un fragmento más específico.`);
      const task = matches[0]!;
      if (task.done === hecha) return `Esa tarea ya estaba ${hecha ? "hecha" : "abierta"}.`;
      await brain.vault(note.vault).setTaskDone(note, task.line, task.raw, hecha);
      return `${hecha ? "Marqué como hecha" : "Reabrí"}: "${task.text}" en [[${note.title}]].`;
    }),
  );

  register(
    "crear_nota",
    {
      title: "Crear nota",
      description:
        "Crea una nota nueva. Nunca sobrescribe: falla si ya existe. Crea las carpetas que falten.",
      inputSchema: {
        ruta: z.string().min(1).describe("Ruta relativa, p. ej. Ideas/Asistente de voz.md"),
        contenido: z.string().describe("Cuerpo en Markdown. Usa [[enlaces]] a notas existentes."),
        etiquetas: z.array(z.string()).optional(),
        propiedades: z
          .record(z.string(), z.unknown())
          .optional()
          .describe("Propiedades extra para el frontmatter (p. ej. estado, fecha)."),
        vault: vaultParam,
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    handle(brain, async ({ ruta, contenido, etiquetas, propiedades, vault }) => {
      requireWritable(brain);
      const v = brain.vault(vault);
      const { rel, abs } = await v.safePath(ruta);
      const props: Record<string, unknown> = { ...(propiedades ?? {}) };
      if (etiquetas?.length) props["tags"] = etiquetas.map((t) => t.replace(/^#/, ""));
      const front = Object.keys(props).length ? `---\n${toYaml(props).trimEnd()}\n---\n` : "";
      const body = contenido.endsWith("\n") ? contenido : `${contenido}\n`;
      const note = await v.write(rel, abs, `${front}${body}`, true);
      return `Creé [[${note.title}]] en ${ref(note, multi())}.`;
    }),
  );

  register(
    "anexar_a_nota",
    {
      title: "Anexar a nota",
      description:
        "Agrega texto al final de una nota existente, o al final de la sección de un encabezado (lo crea si no existe).",
      inputSchema: {
        nota: z.string().min(1),
        texto: z.string().min(1),
        bajo_encabezado: z.string().optional().describe('Encabezado destino, p. ej. "Pendientes".'),
        vault: vaultParam,
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    handle(brain, async ({ nota, texto, bajo_encabezado, vault }) => {
      requireWritable(brain);
      const note = brain.find(nota, vault);
      const v = brain.vault(note.vault);
      const { rel, abs } = await v.safePath(note.path);
      const current = await v.readText(note);
      const next = bajo_encabezado
        ? insertUnderHeading(current, bajo_encabezado, texto.trimEnd())
        : appendText(current, texto.trimEnd());
      await v.write(rel, abs, next, false);
      return `Agregué el texto a [[${note.title}]]${bajo_encabezado ? ` bajo "${bajo_encabezado}"` : ""}.`;
    }),
  );

  register(
    "editar_nota",
    {
      title: "Editar nota",
      description:
        "Reemplaza un fragmento exacto de una nota por otro. El fragmento debe aparecer exactamente una vez; lee la nota antes para copiarlo tal cual.",
      inputSchema: {
        nota: z.string().min(1),
        texto_actual: z.string().min(1),
        texto_nuevo: z.string(),
        vault: vaultParam,
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    handle(brain, async ({ nota, texto_actual, texto_nuevo, vault }) => {
      requireWritable(brain);
      const note = brain.find(nota, vault);
      const v = brain.vault(note.vault);
      const { rel, abs } = await v.safePath(note.path);
      const current = await v.readText(note);
      const count = current.split(texto_actual).length - 1;
      if (count === 0)
        throw new VaultError(`No encontré ese texto exacto en [[${note.title}]]. Léela de nuevo y cópialo tal cual.`);
      if (count > 1)
        throw new VaultError(`Ese texto aparece ${count} veces en [[${note.title}]]; incluye más contexto para que sea único.`);
      await v.write(rel, abs, current.replace(texto_actual, () => texto_nuevo), false);
      return `Edité [[${note.title}]].`;
    }),
  );

  register(
    "nota_diaria",
    {
      title: "Nota diaria",
      description:
"Lee la nota diaria (usa la carpeta, el formato y la plantilla configurados en Obsidian). Con 'anexar', agrega texto y crea la nota si no existe. Si el vault no tiene notas diarias configuradas, no crea nada sin el parámetro forzar.",
      inputSchema: {
        fecha: z.string().optional().describe('AAAA-MM-DD, "hoy", "ayer" o "mañana". Por defecto hoy.'),
        anexar: z.string().optional().describe("Texto a agregar, p. ej. '- [ ] Llamar a Laura'."),
        bajo_encabezado: z.string().optional(),
        forzar: z
          .boolean()
          .default(false)
          .describe("Crear la nota en la raíz aunque Obsidian no tenga notas diarias configuradas."),
        vault: vaultParam,
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    handle(brain, async ({ fecha, anexar, bajo_encabezado, forzar, vault }) => {
      const v: Vault = brain.vault(vault);
      const day = parseDay(fecha);
      const settings = await v.dailySettings();
      const name = formatDate(day, settings.format);
      const relPath = settings.folder ? `${settings.folder}/${name}.md` : `${name}.md`;
      const existing = v.notes.get(relPath);
      if (!anexar) {
        if (!existing) return `No existe la nota diaria del ${formatDate(day, "YYYY-MM-DD")} (${relPath}).`;
        return `# ${existing.title}\nRuta: ${relPath}\n\n---\n${truncate(await v.readText(existing))}`;
      }
      requireWritable(brain);
      if (!existing && !settings.configured && !forzar)
        throw new VaultError(
          `El vault "${v.name}" no tiene notas diarias configuradas en Obsidian, así que no creé ${relPath}. Revisa su AGENTS.md para saber dónde capturar, o vuelve a llamar con forzar: true si de verdad quieres la nota en la raíz.`,
        );
      const { rel, abs } = await v.safePath(relPath);
      let current: string;
      if (existing) current = await v.readText(existing);
      else {
        const template = (await v.templateText(settings.template)) ?? "";
        const now = new Date();
        const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
        current = template
          .replace(/\{\{\s*(date|title)(?::[^}]*)?\s*\}\}/g, name)
          .replace(/\{\{\s*time(?::[^}]*)?\s*\}\}/g, time);
      }
      const next = bajo_encabezado
        ? insertUnderHeading(current, bajo_encabezado, anexar.trimEnd())
        : appendText(current, anexar.trimEnd());
      await v.write(rel, abs, next, !existing);
      return `${existing ? "Agregué a" : "Creé"} la nota diaria [[${path.posix.basename(rel, ".md")}]].`;
    }),
  );

  return server;
};
