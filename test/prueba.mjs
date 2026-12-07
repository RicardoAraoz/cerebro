// End-to-end test: starts the bundled server over stdio and calls every tool
// through the real MCP client, against a throwaway copy of the sample vault.
import { chmodSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const work = mkdtempSync(path.join(os.tmpdir(), "cerebro-"));
const vault = path.join(work, "vault");
cpSync(path.join(here, "vault-ejemplo"), vault, { recursive: true, verbatimSymlinks: true });
const outside = path.join(work, "fuera");
cpSync(path.join(here, "fuera"), outside, { recursive: true });
rmSync(path.join(vault, "Escape"), { force: true });
symlinkSync(outside, path.join(vault, "Escape"));

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(here, "..", "dist", "cerebro.mjs"), "--vault", `Pruebas=${vault}`],
  stderr: "pipe",
  // The SDK passes only a few variables by default; keep TZ so "today" matches the test.
  env: { ...process.env },
});
const client = new Client({ name: "prueba", version: "1" });
await client.connect(transport);

let passed = 0;
const call = async (name, args = {}) => {
  const result = await client.callTool({ name, arguments: args });
  return { text: result.content.map((c) => c.text).join("\n"), error: !!result.isError };
};
const check = async (label, fn) => {
  await fn();
  passed++;
  console.log(`✓ ${label}`);
};
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

try {
  await check("expone las 14 herramientas e instrucciones", async () => {
    const { tools } = await client.listTools();
    assert.equal(tools.length, 14);
    assert.match(client.getInstructions() ?? "", /segundo cerebro/);
  });

  await check("busca ignorando acentos y con errores de dedo", async () => {
    const r = await call("buscar_notas", { consulta: "conciliacion" });
    assert.match(r.text, /Conciliación automática/);
    const typo = await call("buscar_notas", { consulta: "depositos duplicdos" });
    assert.match(typo.text, /Tienda en línea/);
  });

  await check("el código no genera etiquetas ni enlaces falsos", async () => {
    const r = await call("listar_etiquetas");
    assert.doesNotMatch(r.text, /#etiqueta/);
    assert.match(r.text, /#trabajo \(2\)/);
    assert.match(r.text, /#trabajo\/ia \(1\)/);
  });

  await check("filtra por etiqueta jerárquica", async () => {
    const r = await call("buscar_notas", { consulta: "automaticamente", etiqueta: "trabajo" });
    assert.match(r.text, /Conciliación automática/);
  });

  await check("lee por alias con enlaces, rotos y backlinks", async () => {
    const r = await call("leer_nota", { nota: "Tienda" });
    assert.match(r.text, /Ruta: Proyectos\/Tienda en línea\.md/);
    assert.match(r.text, /Enlaza a: .*\[\[Bot de pagos\]\].*\[\[Laura\]\].*\[\[Conciliación automática\]\]/);
    assert.match(r.text, /Adjuntos enlazados \(1\): Ideas\/diagrama\.png/);
    assert.match(r.text, /Enlaces sin destino: \[\[Nota que no existe\]\]$/m);
    assert.match(r.text, /La enlazan: .*Bot de pagos.*Laura|La enlazan: .*Laura.*Bot de pagos/);
  });

  await check("encuentra notas relacionadas por enlaces y etiquetas", async () => {
    const r = await call("notas_relacionadas", { nota: "Conciliación automática" });
    assert.match(r.text, /Tienda en línea/);
    assert.match(r.text, /Asistente.*etiquetas en común: #idea/);
  });

  await check("lista carpetas y recientes", async () => {
    const root = await call("listar_carpeta");
    assert.match(root.text, /📁 Proyectos\/ \(2 notas\)/);
    assert.doesNotMatch(root.text, /Escape|secreto/);
    const recent = await call("notas_recientes", { dias: 1 });
    assert.match(recent.text, /Tienda en línea/);
  });

  await check("crea nota con propiedades sin sobrescribir", async () => {
    const r = await call("crear_nota", {
      ruta: "Ideas/Voz",
      contenido: "Activar con palabra clave. Relacionado con [[Asistente]].",
      etiquetas: ["#idea"],
      propiedades: { estado: "borrador" },
    });
    assert.match(r.text, /Creé \[\[Voz\]\]/);
    const text = readFileSync(path.join(vault, "Ideas/Voz.md"), "utf8");
    assert.match(text, /^---\nestado: borrador\ntags:\n  - idea\n---\n/);
    const again = await call("crear_nota", { ruta: "Ideas/Voz.md", contenido: "x" });
    assert.ok(again.error);
    assert.match(again.text, /Ya existe/);
    const back = await call("leer_nota", { nota: "Asistente" });
    assert.match(back.text, /La enlazan: \[\[Voz\]\]/);
  });

  await check("anexa bajo un encabezado sin romper la sección siguiente", async () => {
    await call("anexar_a_nota", { nota: "Tienda", texto: "- [ ] Validar con Laura", bajo_encabezado: "Pendientes" });
    const text = readFileSync(path.join(vault, "Proyectos/Tienda en línea.md"), "utf8");
    assert.match(text, /- \[ \] Revisar depósitos duplicados\n- \[ \] Validar con Laura\n\n## Bitácora/);
  });

  await check("edita solo fragmentos únicos", async () => {
    const ok = await call("editar_nota", { nota: "Laura", texto_actual: "Diseñadora del equipo", texto_nuevo: "Diseñadora principal del equipo" });
    assert.ok(!ok.error, ok.text);
    assert.match(readFileSync(path.join(vault, "Personas/Laura.md"), "utf8"), /Diseñadora principal/);
    const missing = await call("editar_nota", { nota: "Laura", texto_actual: "no está", texto_nuevo: "x" });
    assert.ok(missing.error);
  });

  await check("nota diaria con plantilla, carpeta y formato de Obsidian", async () => {
    const empty = await call("nota_diaria");
    assert.match(empty.text, /No existe/);
    await call("nota_diaria", { anexar: "- [ ] Llamar a [[Laura]]", bajo_encabezado: "Pendientes" });
    await call("nota_diaria", { anexar: "Idea suelta" });
    const file = path.join(vault, "Diario", `${today()}.md`);
    const text = readFileSync(file, "utf8");
    assert.equal(text, `# ${today()}\n\n## Pendientes\n- [ ] Llamar a [[Laura]]\n\n## Notas\nIdea suelta\n`);
    const read = await call("nota_diaria", { fecha: "hoy" });
    assert.match(read.text, /Llamar a/);
  });

  await check("sin notas diarias configuradas no crea archivos en la raíz", async () => {
    rmSync(path.join(vault, ".obsidian", "daily-notes.json"));
    const r = await call("nota_diaria", { fecha: "mañana", anexar: "x" });
    assert.ok(r.error);
    assert.match(r.text, /no tiene notas diarias configuradas/);
    const vaults = await call("listar_vaults");
    assert.match(vaults.text, /Sin notas diarias configuradas/);
    assert.match(vaults.text, /1 adjuntos/);
    const forced = await call("nota_diaria", { fecha: "mañana", anexar: "x", forzar: true });
    assert.ok(!forced.error, forced.text);
  });

  await check("detecta cambios hechos fuera (p. ej. desde Obsidian)", async () => {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(path.join(vault, "Ideas/Externa.md"), "Escrita a mano con la palabra zanahoria.");
    await new Promise((r) => setTimeout(r, 1700));
    const r = await call("buscar_notas", { consulta: "zanahoria" });
    assert.match(r.text, /Externa/);
  });

  await check("lista tareas con fecha primero y sin plantillas", async () => {
    const r = await call("listar_tareas");
    const lines = r.text.split("\n");
    assert.match(lines[0], /^5 pendientes:/);
    assert.match(lines[1], /Enviar reporte de errores — \[\[Bot de pagos\]\] › Pendientes · venció 2020-01-15/);
    // A task in today's daily note is due today.
    assert.match(lines[2], new RegExp(`Llamar a \\[\\[Laura\\]\\] — \\[\\[${today()}\\]\\] › Pendientes · vence hoy`));
    assert.match(lines[3], /Probar con datos reales — .* · vence 2099-03-01/);
    assert.match(lines[4], /Revisar depósitos duplicados — \[\[Tienda en línea\]\] › Pendientes$/);
    assert.doesNotMatch(r.text, /Definir objetivo|Idea descartada|Instalar dependencias/);
    const vencidas = await call("listar_tareas", { hasta: "hoy" });
    assert.match(vencidas.text, /^2 pendientes:/);
    const hechas = await call("listar_tareas", { estado: "hechas" });
    assert.match(hechas.text, /Instalar dependencias/);
  });

  await check("marca y reabre una tarea sin tocar el resto de la nota", async () => {
    const file = path.join(vault, "Proyectos/Bot de pagos.md");
    const before = readFileSync(file, "utf8");
    const r = await call("marcar_tarea", { nota: "Bot de pagos", texto: "reporte de errores" });
    assert.match(r.text, /Marqué como hecha: "Enviar reporte de errores"/);
    assert.equal(readFileSync(file, "utf8"), before.replace("- [ ] Enviar reporte", "- [x] Enviar reporte"));
    const ambigua = await call("marcar_tarea", { nota: "Bot de pagos", texto: "e" });
    assert.ok(ambigua.error);
    await call("marcar_tarea", { nota: "Bot de pagos", texto: "reporte de errores", hecha: false });
    assert.equal(readFileSync(file, "utf8"), before);
  });

  await check("lista proyectos con prioridad y siguiente paso", async () => {
    const r = await call("listar_proyectos");
    const lines = r.text.split("\n");
    assert.match(lines[0], /^- \[\[Bot de pagos\]\] \(Pruebas\) — prioridad: principal, 2 pendientes$/);
    assert.match(lines[1], /Siguiente: Probar el bot con los depósitos de octubre\./);
    assert.match(r.text, /\[\[Tienda en línea\]\] \(Pruebas\) — estado: activo, 2 pendientes/);
    assert.doesNotMatch(r.text, /Proyecto\]\]|Conciliación/);
  });

  await check("bloquea rutas fuera del vault", async () => {
    for (const ruta of ["../fuera/x", "/etc/passwd", ".obsidian/app", "Escape/robado", "a/../../b", "C:/x"]) {
      const r = await call("crear_nota", { ruta, contenido: "x" });
      assert.ok(r.error, `debió rechazar ${ruta}`);
    }
    assert.ok(!existsSync(path.join(outside, "robado.md")));
    const r = await call("leer_nota", { nota: "secreto" });
    assert.ok(r.error);
  });

  console.log(`\n${passed} pruebas pasaron.`);
} finally {
  await client.close();
  rmSync(work, { recursive: true, force: true });
}

// Read-only mode: a second server that must refuse writes.
const ro = new Client({ name: "prueba-ro", version: "1" });
await ro.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [path.join(here, "..", "dist", "cerebro.mjs"), "--vault", path.join(here, "vault-ejemplo"), "--solo-lectura"],
    stderr: "pipe",
  // The SDK passes only a few variables by default; keep TZ so "today" matches the test.
  env: { ...process.env },
  }),
);
const denied = await ro.callTool({ name: "crear_nota", arguments: { ruta: "x", contenido: "x" } });
assert.ok(denied.isError && /solo lectura/.test(denied.content[0].text));
await ro.close();
console.log("✓ el modo solo lectura rechaza escrituras");

// A vault that can't be read yet (macOS permissions, or iCloud still downloading):
// the server must still connect right away and explain the problem in the tool result.
{
  const work2 = mkdtempSync(path.join(os.tmpdir(), "cerebro-"));
  const locked = path.join(work2, "bloqueado");
  cpSync(path.join(here, "vault-ejemplo"), locked, { recursive: true, verbatimSymlinks: true });
  chmodSync(locked, 0o000);
  const slow = new Client({ name: "prueba-bloqueado", version: "1" });
  try {
    await slow.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [path.join(here, "..", "dist", "cerebro.mjs"), "--vault", `Bloqueado=${locked}`],
        stderr: "pipe",
        env: { ...process.env },
      }),
    );
    const r = await slow.callTool({ name: "buscar_notas", arguments: { consulta: "proyecto" } });
    assert.ok(r.isError && /Acceso total al disco/.test(r.content[0].text));
    console.log("✓ conecta antes de indexar y explica si no puede leer el vault");
  } finally {
    await slow.close();
    chmodSync(locked, 0o755);
    rmSync(work2, { recursive: true, force: true });
  }
}

// --idioma en: English tool names, texts and argument names; the same behavior underneath.
{
  const en = new Client({ name: "prueba-ingles", version: "1" });
  await en.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [path.join(here, "..", "dist", "cerebro.mjs"), "--vault", `Pruebas=${path.join(here, "vault-ejemplo")}`, "--solo-lectura", "--idioma", "en"],
      stderr: "pipe",
      env: { ...process.env },
    }),
  );
  try {
    const { tools } = await en.listTools();
    assert.equal(tools.length, 14);
    assert.ok(tools.every((t) => /^[a-z_]+$/.test(t.name) && !/[áéíóúñ]/.test(t.description)));
    assert.match(en.getInstructions(), /search_notes/);
    const search = await en.callTool({ name: "search_notes", arguments: { query: "tienda", limit: 3 } });
    assert.ok(!search.isError && /\[\[Tienda en línea\]\]/.test(search.content[0].text));
    const note = await en.callTool({ name: "read_note", arguments: { note: "Laura" } });
    assert.ok(!note.isError && /Diseñadora/.test(note.content[0].text));
    const tasks = await en.callTool({ name: "list_tasks", arguments: { status: "all", until: "today" } });
    assert.ok(!tasks.isError, tasks.content[0].text);
    const bad = await en.callTool({ name: "list_tasks", arguments: { status: "abiertas" } }).catch((e) => ({ isError: true, content: [{ text: e.message }] }));
    assert.ok(bad.isError, "el estado en español no vale con --idioma en");
    console.log("✓ --idioma en publica las herramientas en inglés y funcionan igual");
  } finally {
    await en.close();
  }
}
