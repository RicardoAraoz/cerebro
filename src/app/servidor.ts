import { createReadStream, promises as fs } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import os from "node:os";
import path from "node:path";

import { isoDay, listProjects, listTasks, taskCounts, type TaskRef } from "../agenda.js";
import { snippet, splitFrontmatter } from "../markdown.js";
import { appendText, insertUnderHeading } from "../tools.js";
import { Brain, VaultError, type Note, type Vault } from "../vault.js";
import { Assistant, type AssistantEvent, type Turn } from "./asistente.js";
import { APP_HTML, APP_ICON, APP_ICON_PNG, APP_MANIFEST, APP_SCRIPT_HASH } from "./recursos.generated.js";

export interface AppOptions {
  port: number;
  host: string;
  inbox: string | null;
  userName: string;
  model: string;
  version: string;
}

const COOKIE = "cerebro_sesion";
const MAX_BODY = 64 * 1024;
/** Failed sign-ins allowed per minute before /entrar answers 429. */
const MAX_FAILED_LOGINS = 10;

const configDir = () => process.env["CEREBRO_CONFIG"] ?? path.join(os.homedir(), ".config", "cerebro");

/** Read a secret file, or create it with a random value (0600) when asked to. */
const readSecret = async (name: string, create: boolean): Promise<string | null> => {
  const file = path.join(configDir(), name);
  try {
    const value = (await fs.readFile(file, "utf8")).trim();
    if (value) return value;
  } catch {
    /* missing */
  }
  if (!create) return null;
  const value = randomBytes(24).toString("base64url");
  await fs.mkdir(configDir(), { recursive: true, mode: 0o700 });
  await fs.writeFile(file, `${value}\n`, { mode: 0o600 });
  return value;
};

const sameSecret = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

const readBody = (req: IncomingMessage): Promise<Record<string, unknown>> =>
  new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new VaultError("La solicitud es demasiado grande."));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(chunks.length ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>) : {});
      } catch {
        reject(new VaultError("El cuerpo de la solicitud no es JSON válido."));
      }
    });
    req.on("error", reject);
  });

const MIME: Record<string, string> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/plain; charset=utf-8",
  ".json": "text/plain; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
};

const taskJson = (t: TaskRef) => ({
  id: t.id,
  vault: t.vault,
  ruta: t.path,
  nota: t.title,
  linea: t.line,
  raw: t.raw,
  texto: t.text,
  hecha: t.done,
  fecha: t.due,
  seccion: t.section,
});

const noteSummary = (n: Note) => ({
  id: `${n.vault}:${n.path}`,
  vault: n.vault,
  ruta: n.path,
  titulo: n.title,
  etiquetas: n.tags,
  modificada: n.mtimeMs,
});

/** Where quick captures go: an explicit "Vault:ruta", or the first note titled "Bandeja". */
const findInbox = (brain: Brain, spec: string | null): { vault: Vault; path: string } | null => {
  if (spec) {
    const colon = spec.indexOf(":");
    const vault = colon > 0 ? brain.vault(spec.slice(0, colon)) : brain.vault();
    const ref = colon > 0 ? spec.slice(colon + 1) : spec;
    const note = vault.resolveAll(ref)[0];
    return { vault, path: note?.path ?? (ref.endsWith(".md") ? ref : `${ref}.md`) };
  }
  for (const vault of brain.vaults.values()) {
    const note = vault.resolveAll("Bandeja")[0];
    if (note) return { vault, path: note.path };
  }
  return null;
};

export const startApp = async (brain: Brain, options: AppOptions) => {
  const key = (await readSecret("clave_app", true))!;
  const apiKey = process.env["ANTHROPIC_API_KEY"]?.trim() || (await readSecret("anthropic_key", false));
  const assistant = apiKey
    ? new Assistant(
        brain,
        {
          apiKey,
          model: options.model,
          baseUrl: process.env["CEREBRO_ANTHROPIC_URL"] ?? "https://api.anthropic.com",
          userName: options.userName,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
        options.version,
      )
    : null;

  const authorized = (req: IncomingMessage) => {
    const cookie = req.headers.cookie ?? "";
    const match = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(cookie);
    return !!match && sameSecret(decodeURIComponent(match[1]!), key);
  };

  const handlers: Record<string, (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void>> = {
    "GET /api/estado": async (_req, res) => {
      await brain.refresh();
      const inbox = findInbox(brain, options.inbox);
      json(res, 200, {
        version: options.version,
        nombre: options.userName,
        asistente: !!assistant,
        modelo: assistant ? options.model : null,
        bandeja: inbox ? `${inbox.vault.name}:${inbox.path}` : null,
        soloLectura: brain.readOnly,
        vaults: [...brain.vaults.values()].map((v) => ({ nombre: v.name, notas: v.notes.size })),
      });
    },

    "GET /api/grafo": async (_req, res) => {
      await brain.refresh();
      const nodes = [];
      const edges: [string, string][] = [];
      // The same projects as the Projects view, so the big dots of the brain match it.
      const projects = new Map(listProjects(brain).map((p) => [p.id, p.title]));
      for (const v of brain.vaults.values()) {
        for (const n of v.notes.values()) {
          const out = v.outgoing(n).resolved;
          const proyecto = projects.get(`${v.name}:${n.path}`);
          nodes.push({ ...noteSummary(n), carpeta: path.posix.dirname(n.path), ...(proyecto ? { proyecto } : {}) });
          for (const target of out) edges.push([`${v.name}:${n.path}`, `${v.name}:${target.path}`]);
        }
      }
      json(res, 200, { nodos: nodes, enlaces: edges });
    },

    "GET /api/buscar": async (_req, res, url) => {
      await brain.refresh();
      const q = url.searchParams.get("q")?.trim() ?? "";
      if (!q) return json(res, 200, { resultados: [] });
      const hits = brain.search(q, { vault: url.searchParams.get("vault") || undefined, limit: 30 });
      json(res, 200, {
        resultados: hits.map((h) => ({ ...noteSummary(h.note), fragmento: h.excerpt })),
      });
    },

    "GET /api/resumen": async (_req, res) => {
      await brain.refresh();
      json(res, 200, { fecha: isoDay(), ...taskCounts(brain) });
    },

    "GET /api/tareas": async (_req, res, url) => {
      await brain.refresh();
      const estado = url.searchParams.get("estado");
      const tasks = listTasks(brain, {
        vault: url.searchParams.get("vault") || undefined,
        state: estado === "hechas" || estado === "todas" ? estado : "abiertas",
      });
      json(res, 200, { hoy: isoDay(), tareas: tasks.map(taskJson) });
    },

    "POST /api/tareas/marcar": async (req, res) => {
      if (brain.readOnly) throw new VaultError("La app está en modo solo lectura.");
      const body = await readBody(req);
      await brain.refresh();
      const v = brain.vault(String(body["vault"] ?? ""));
      const note = v.notes.get(String(body["ruta"] ?? ""));
      if (!note) throw new VaultError("La nota de esa tarea ya no existe.");
      const updated = await v.setTaskDone(note, Number(body["linea"]), String(body["raw"] ?? ""), body["hecha"] === true);
      const task = updated.tasks.find((t) => t.line === Number(body["linea"])) ?? updated.tasks.find((t) => t.raw.replace(/\[.\]/, "") === String(body["raw"]).replace(/\[.\]/, ""));
      json(res, 200, { ok: true, tarea: task ? taskJson({ ...task, id: `${v.name}:${note.path}:${task.line}`, vault: v.name, path: note.path, title: note.title, mtimeMs: updated.mtimeMs }) : null });
    },

    "GET /api/proyectos": async (_req, res) => {
      await brain.refresh();
      json(res, 200, {
        proyectos: listProjects(brain).map((p) => ({
          id: p.id,
          vault: p.vault,
          ruta: p.path,
          titulo: p.title,
          area: p.area,
          prioridad: p.priority,
          estado: p.status,
          revisado: p.reviewed,
          siguiente: p.next,
          pendientes: p.openTasks,
          modificada: p.mtimeMs,
        })),
      });
    },

    "GET /api/recientes": async (_req, res, url) => {
      await brain.refresh();
      const limit = Math.min(Number(url.searchParams.get("limite")) || 30, 100);
      const notes = [...brain.vaults.values()]
        .flatMap((v) => [...v.notes.values()])
        .sort((a, b) => b.mtimeMs - a.mtimeMs)
        .slice(0, limit);
      json(res, 200, {
        notas: notes.map((n) => ({ ...noteSummary(n), fragmento: snippet(n.body, [], 140, n.title) })),
      });
    },

    "GET /api/nota": async (_req, res, url) => {
      await brain.refresh();
      const ref = url.searchParams.get("ref") ?? "";
      const vaultName = url.searchParams.get("vault") || undefined;
      const note = brain.find(ref, vaultName);
      const v = brain.vault(note.vault);
      const text = await v.readText(note);
      const { frontmatter, body } = splitFrontmatter(text);
      const { resolved, attachments, broken } = v.outgoing(note);
      json(res, 200, {
        ...noteSummary(note),
        propiedades: frontmatter,
        contenido: body,
        enlaces: resolved.map(noteSummary),
        adjuntos: attachments,
        rotos: broken,
        menciones: v.backlinks(note).map(noteSummary),
        tareas: note.tasks.map((t) => ({ linea: t.line, raw: t.raw, texto: t.text, hecha: t.done, fecha: t.due })),
      });
    },

    "GET /api/adjunto": async (_req, res, url) => {
      const v = brain.vault(url.searchParams.get("vault") ?? undefined);
      const rel = url.searchParams.get("ruta") ?? "";
      const resolved = v.resolveAttachment(rel) ?? rel;
      const file = await v.safeFilePath(resolved);
      const stat = await fs.stat(file);
      if (!stat.isFile()) throw new VaultError("No es un archivo.");
      // Read the first byte before answering, so an unreadable file (for example, one that
      // iCloud has not downloaded yet) becomes a clear error instead of a broken response.
      const handle = await fs.open(file, "r").catch(() => null);
      const readable = handle ? await handle.read(Buffer.alloc(1), 0, 1, 0).then(() => true, () => false) : false;
      await handle?.close();
      if (!readable)
        throw new VaultError(`No pude leer ${path.basename(file)}. Si está en iCloud, ábrelo una vez en la Mac para que se descargue.`);
      const type = MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream";
      res.writeHead(200, {
        "content-type": type,
        "content-length": stat.size,
        "cache-control": "private, max-age=300",
        "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(path.basename(file))}`,
        // Attachments are untrusted content: never let them run script in the app's origin.
        "content-security-policy": "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'",
        "x-content-type-options": "nosniff",
      });
      const stream = createReadStream(file);
      stream.on("error", () => res.destroy());
      stream.pipe(res);
    },

    "POST /api/capturar": async (req, res) => {
      if (brain.readOnly) throw new VaultError("La app está en modo solo lectura.");
      const body = await readBody(req);
      const texto = String(body["texto"] ?? "").trim();
      const tarea = body["tipo"] === "tarea";
      const fecha = typeof body["fecha"] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body["fecha"]) ? body["fecha"] : null;
      if (!texto) throw new VaultError("Escribe o dicta algo para capturar.");
      if (texto.length > 4000) throw new VaultError("La captura es muy larga; guárdala como nota.");
      await brain.refresh();
      const inbox = findInbox(brain, options.inbox);
      if (!inbox)
        throw new VaultError('No encontré una nota "Bandeja". Inicia la app con --bandeja "Vault:ruta/de/la/nota.md".');
      const { vault } = inbox;
      const { rel, abs } = await vault.safePath(inbox.path);
      const existing = vault.notes.get(rel);
      const current = existing ? await vault.readText(existing) : "# Bandeja\n";
      const now = new Date();
      const stamp = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(now);
      const line = tarea ? `- [ ] ${texto.replace(/\s*\n\s*/g, " ")}${fecha ? ` 📅 ${fecha}` : ""}` : `- ${stamp} · ${texto.replace(/\s*\n\s*/g, " ")}`;
      const heading = tarea ? "Pendientes" : "Notas rápidas";
      const hasHeading = new RegExp(`^#{1,6}\\s+${heading}\\s*$`, "mi").test(current);
      const next = hasHeading || existing ? insertUnderHeading(current, heading, line) : appendText(current, line);
      await vault.write(rel, abs, next, !existing);
      json(res, 200, { ok: true, destino: `${vault.name}:${rel}`, linea: line });
    },

    "POST /api/preguntar": async (req, res) => {
      if (!assistant)
        throw new VaultError("El asistente no está configurado: falta tu llave de la API de Claude.");
      const body = await readBody(req);
      const pregunta = String(body["pregunta"] ?? "").trim();
      if (!pregunta) throw new VaultError("Escribe o dicta una pregunta.");
      const historial = (Array.isArray(body["historial"]) ? body["historial"] : [])
        .filter((t): t is Turn => !!t && typeof t === "object" && typeof (t as Turn).texto === "string")
        .map((t) => ({ rol: t.rol === "asistente" ? ("asistente" as const) : ("usuario" as const), texto: t.texto.slice(0, 8000) }));
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store",
        "x-accel-buffering": "no",
        connection: "keep-alive",
      });
      const abort = new AbortController();
      res.on("close", () => abort.abort());
      const emit = (e: AssistantEvent) => {
        if (!res.writableEnded) res.write(`data: ${JSON.stringify(e)}\n\n`);
      };
      try {
        await assistant.ask(pregunta, historial, emit, abort.signal, { web: body["web"] === true });
      } catch (error) {
        if (!abort.signal.aborted)
          emit({ tipo: "error", mensaje: error instanceof Error ? error.message : String(error) });
      }
      res.end();
    },
  };

  let failedLogins: number[] = [];

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://cerebro.local");
    try {
      res.setHeader("x-frame-options", "DENY");
      res.setHeader("referrer-policy", "no-referrer");
      res.setHeader("x-content-type-options", "nosniff");
      res.setHeader("permissions-policy", "camera=(), geolocation=(), payment=(), usb=(), microphone=(self)");
      res.setHeader("cross-origin-opener-policy", "same-origin");
      res.setHeader("cross-origin-resource-policy", "same-origin");
      if (req.method === "GET" && url.pathname === "/entrar") {
        const now = Date.now();
        failedLogins = failedLogins.filter((t) => now - t < 60_000);
        if (failedLogins.length >= MAX_FAILED_LOGINS) {
          res.writeHead(429, { "content-type": "text/plain; charset=utf-8", "retry-after": "60" });
          return res.end("Demasiados intentos. Espera un minuto.");
        }
        const given = url.searchParams.get("clave") ?? "";
        if (!sameSecret(given, key)) {
          failedLogins.push(now);
          process.stderr.write(`cerebro app: intento de entrada con clave incorrecta (${new Date(now).toISOString()})\n`);
          res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
          return res.end("Clave incorrecta. Copia otra vez el enlace que muestra la Mac al iniciar Cerebro.");
        }
        // Behind Tailscale's HTTPS proxy the cookie can also require HTTPS.
        const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
        res.writeHead(303, {
          location: "/",
          "set-cookie": `${COOKIE}=${encodeURIComponent(key)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${secure}`,
        });
        return res.end();
      }
      if (req.method === "GET" && url.pathname === "/manifest.webmanifest") {
        res.writeHead(200, { "content-type": "application/manifest+json" });
        return res.end(APP_MANIFEST);
      }
      if (req.method === "GET" && url.pathname === "/icono-180.png") {
        res.writeHead(200, { "content-type": "image/png", "cache-control": "max-age=86400" });
        return res.end(Buffer.from(APP_ICON_PNG, "base64"));
      }
      if (req.method === "GET" && url.pathname === "/icono.svg") {
        res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "max-age=86400" });
        return res.end(APP_ICON);
      }
      if (!authorized(req)) {
        if (url.pathname.startsWith("/api/")) return json(res, 401, { error: "Sesión no iniciada." });
        res.writeHead(401, { "content-type": "text/html; charset=utf-8" });
        return res.end(
          `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Cerebro</title><body style="font-family:system-ui;background:#16173a;color:#ece9f7;padding:2rem;line-height:1.6;max-width:32rem;margin:auto"><h1 style="font-weight:600">Cerebro está cerrado</h1><p>Abre el enlace de entrada que muestra tu Mac al iniciar Cerebro. Lo encuentras con:</p><pre style="background:#23254d;padding:1rem;border-radius:10px;white-space:pre-wrap">cat ~/.config/cerebro/enlace.txt</pre></body>`,
        );
      }
      if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "content-security-policy":
            `default-src 'self'; script-src 'self' '${APP_SCRIPT_HASH}'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`,
        });
        return res.end(APP_HTML);
      }
      const handler = handlers[`${req.method} ${url.pathname}`];
      if (!handler) return json(res, 404, { error: "No existe." });
      if (req.method === "POST" && req.headers["x-cerebro"] !== "1")
        return json(res, 403, { error: "Solicitud no permitida." });
      await handler(req, res, url);
    } catch (error) {
      const message =
        error instanceof VaultError ? error.message : `Error inesperado: ${error instanceof Error ? error.message : String(error)}`;
      if (!(error instanceof VaultError)) process.stderr.write(`cerebro app: ${String(error instanceof Error ? error.stack : error)}\n`);
      if (res.headersSent) res.end();
      else json(res, error instanceof VaultError ? 400 : 500, { error: message });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host, () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : options.port;
  const local = `http://${options.host === "0.0.0.0" ? "127.0.0.1" : options.host}:${port}`;
  const link = `${local}/entrar?clave=${key}`;
  // The link carries the session key: keep it out of the log, which other users may read.
  const linkFile = path.join(configDir(), "enlace.txt");
  await fs.writeFile(linkFile, `${link}\n`, { mode: 0o600 });
  await fs.chmod(linkFile, 0o600);
  process.stderr.write(
    `cerebro app lista en ${local}\n  Enlace de entrada (no lo compartas): cat ${linkFile}\n  Asistente: ${assistant ? `activo con ${options.model}` : "sin llave de la API de Claude"}\n`,
  );
  return { server, port, key };
};

