import { existsSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { startApp } from "./app/servidor.js";
import { createServer } from "./tools.js";
import { Brain } from "./vault.js";

const VERSION = "0.4.0";

const HELP = `cerebro ${VERSION} — servidor MCP para tus vaults de Obsidian

Uso:
  node cerebro.mjs --vault Nombre=/ruta/al/vault [--vault Otro=/ruta] [--solo-lectura]
  node cerebro.mjs --vault /ruta/al/vault --revisar

Opciones:
  --vault Nombre=/ruta   Vault a conectar (repetible). Sin "Nombre=" usa el nombre de la carpeta.
  --solo-lectura         Desactiva crear, anexar y editar notas.
  --idioma es|en         Idioma de los nombres y descripciones de las herramientas (por defecto es).
                         Con "en" las herramientas se llaman search_notes, read_note…; los resultados siguen en español.
  --revisar              Indexa los vaults, muestra un resumen y termina (no inicia el servidor).

App (en lugar del servidor MCP):
  --app                  Inicia la app web de Cerebro.
  --puerto N             Puerto local (por defecto 4747).
  --host H               Interfaz donde escuchar (por defecto 127.0.0.1).
  --bandeja Vault:ruta   Nota donde caen las capturas (por defecto, la nota "Bandeja").
  --nombre Nombre        Cómo te llama el asistente.
  --modelo id            Modelo de Claude para el asistente (por defecto claude-sonnet-5-5).
  La llave de la API de Claude se lee de ANTHROPIC_API_KEY o de ~/.config/cerebro/anthropic_key.
  --version, --help
`;

const fail = (message: string): never => {
  process.stderr.write(`cerebro: ${message}\n\n${HELP}`);
  process.exit(2);
};

const expandHome = (p: string): string =>
  p === "~" ? os.homedir() : p.startsWith("~/") ? path.join(os.homedir(), p.slice(2)) : p;

const parseArgs = (argv: string[]) => {
  const vaults: { name: string; root: string }[] = [];
  let readOnly = false;
  let language: "es" | "en" = "es";
  let check = false;
  let i = 0;
  const app = { enabled: false, port: 4747, host: "127.0.0.1", inbox: null as string | null, userName: "", model: "claude-sonnet-5-5" };
  const value = (flag: string): string => {
    const v = argv[++i];
    if (v === undefined || v.startsWith("--")) fail(`${flag} necesita un valor.`);
    return v!;
  };
  for (; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      process.stdout.write(HELP);
      process.exit(0);
    } else if (arg === "--version") {
      process.stdout.write(`${VERSION}\n`);
      process.exit(0);
    } else if (arg === "--solo-lectura") readOnly = true;
    else if (arg === "--idioma") {
      const v = value(arg);
      if (v !== "es" && v !== "en") fail('--idioma debe ser "es" o "en".');
      language = v as "es" | "en";
    }
    else if (arg === "--revisar") check = true;
    else if (arg === "--app") app.enabled = true;
    else if (arg === "--puerto") {
      app.port = Number(value(arg));
      if (!Number.isInteger(app.port) || app.port < 0 || app.port > 65535) fail("--puerto debe ser un número entre 0 y 65535.");
    } else if (arg === "--host") app.host = value(arg);
    else if (arg === "--bandeja") app.inbox = value(arg);
    else if (arg === "--nombre") app.userName = value(arg);
    else if (arg === "--modelo") app.model = value(arg);
    else if (arg === "--vault" || arg.startsWith("--vault=")) {
      const value = arg === "--vault" ? argv[++i] : arg.slice("--vault=".length);
      if (!value) fail("--vault necesita un valor.");
      const eq = value!.indexOf("=");
      // "C:\..." on Windows has no "=", so only split on "=" when it comes first.
      const [name, raw] = eq > 0 ? [value!.slice(0, eq), value!.slice(eq + 1)] : [null, value!];
      const root = path.resolve(expandHome(raw));
      if (!existsSync(root) || !statSync(root).isDirectory())
        fail(`La carpeta del vault no existe: ${root}`);
      const finalName = (name ?? path.basename(root)).trim();
      if (vaults.some((v) => v.name === finalName)) fail(`Nombre de vault repetido: ${finalName}`);
      vaults.push({ name: finalName, root });
    } else fail(`Opción desconocida: ${arg}`);
  }
  if (vaults.length === 0) fail("Indica al menos un vault con --vault.");
  return { vaults, readOnly, language, check, app };
};

const main = async () => {
  const { vaults, readOnly, language, check, app } = parseArgs(process.argv.slice(2));
  const brain = new Brain(vaults, readOnly);
  const started = Date.now();
  const index = async () => {
    await brain.refresh();
    const summary = [...brain.vaults.values()]
      .map((v) => `${v.name}: ${v.notes.size} notas`)
      .join(", ");
    process.stderr.write(`cerebro ${VERSION}: ${summary} (indexado en ${Date.now() - started} ms)\n`);
  };
  if (!check && !app.enabled) {
    // Servidor MCP: responde al cliente de inmediato e indexa en segundo plano.
    // Si iCloud tiene que bajar las notas, el primer índice puede tardar minutos,
    // y el cliente se rinde a los ~30 s. Las herramientas esperan ese mismo índice
    // (brain.refresh comparte la tarea en curso) y, si falla, reportan el error.
    const server = createServer(brain, VERSION, language);
    await server.connect(new StdioServerTransport());
    index().catch((error: unknown) => {
      process.stderr.write(`cerebro: ${error instanceof Error ? error.message : String(error)}\n`);
    });
    return;
  }
  await index();
  if (check) {
    for (const v of brain.vaults.values()) {
      const tags = new Set([...v.notes.values()].flatMap((n) => n.tags));
      let links = 0;
      let toFiles = 0;
      const broken: string[] = [];
      for (const n of v.notes.values()) {
        const out = v.outgoing(n);
        links += out.resolved.length;
        toFiles += out.attachments.length;
        for (const target of out.broken) broken.push(`${n.path} → [[${target}]]`);
      }
      const daily = await v.dailySettings();
      const lines = [
        v.name,
        `  ruta: ${v.root}`,
        `  notas: ${v.notes.size} · adjuntos: ${v.attachments.size} · etiquetas: ${tags.size}`,
        `  enlaces entre notas: ${links} · enlaces a adjuntos: ${toFiles} · sin destino: ${broken.length}`,
        `  AGENTS.md: ${v.notes.has("AGENTS.md") ? "sí" : "no"}`,
        `  notas diarias: ${daily.configured ? `carpeta "${daily.folder || "(raíz)"}", formato ${daily.format}` : "no configuradas"}`,
        ...broken.slice(0, 20).map((b) => `    ✗ ${b}`),
        ...(broken.length > 20 ? [`    … y ${broken.length - 20} más`] : []),
      ];
      process.stdout.write(`${lines.join("\n")}\n`);
    }
    return;
  }
  await startApp(brain, { ...app, version: VERSION });
};

main().catch((error: unknown) => {
  process.stderr.write(`cerebro: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
