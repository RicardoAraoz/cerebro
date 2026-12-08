// End-to-end test of the web app: auth, REST endpoints, captures and the assistant
// tool loop against a fake Claude API that scripts a tool call and then an answer.
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const here = path.dirname(fileURLToPath(import.meta.url));
const work = mkdtempSync(path.join(os.tmpdir(), "cerebro-app-"));
const vault = path.join(work, "vault");
cpSync(path.join(here, "vault-ejemplo"), vault, { recursive: true });
const config = path.join(work, "config");

// ---- fake Claude API ----
const requests = [];
const sse = (events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
const fake = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const parsed = JSON.parse(body);
    requests.push({ headers: req.headers, body: parsed });
    res.writeHead(200, { "content-type": "text/event-stream" });
    const last = parsed.messages.at(-1);
    const hasResult = Array.isArray(last.content) && last.content.some((c) => c.type === "tool_result");
    const web = parsed.tools.some((t) => t.type === "web_search_20250305");
    if (web && last.role === "user") {
      // First call: Claude searches and the turn pauses.
      return res.end(sse([
        { type: "message_start", message: { usage: { input_tokens: 50 } } },
        { type: "content_block_start", index: 0, content_block: { type: "server_tool_use", id: "srv1", name: "web_search", input: {} } },
        { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"query":"clima Tijuana"}' } },
        { type: "content_block_stop", index: 0 },
        { type: "content_block_start", index: 1, content_block: { type: "web_search_tool_result", tool_use_id: "srv1", content: [{ type: "web_search_result", url: "https://clima.example/tj", title: "Clima TJ", encrypted_content: "SECRETO1" }] } },
        { type: "content_block_stop", index: 1 },
        { type: "message_delta", delta: { stop_reason: "pause_turn" }, usage: { output_tokens: 5 } },
      ]));
    }
    if (web && last.role === "assistant") {
      // Resumed after pause_turn: answer with a citation.
      return res.end(sse([
        { type: "message_start", message: { usage: { input_tokens: 80 } } },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "citations_delta", citation: { type: "web_search_result_location", url: "https://clima.example/tj", title: "Clima TJ", encrypted_index: "IDX1", cited_text: "Soleado" } } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hoy está soleado." } },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 6 } },
      ]));
    }
    if (!hasResult) {
      res.end(sse([
        { type: "message_start", message: { usage: { input_tokens: 100, cache_read_input_tokens: 0 } } },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Déjame buscar. " } },
        { type: "content_block_stop", index: 0 },
        { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "t1", name: "buscar_notas", input: {} } },
        { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"consulta": "depó' } },
        { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: 'sitos"}' } },
        { type: "content_block_stop", index: 1 },
        { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 20 } },
        { type: "message_stop" },
      ]));
    } else {
      res.end(sse([
        { type: "message_start", message: { usage: { input_tokens: 300, cache_read_input_tokens: 250 } } },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Según [[Tienda en línea]], " } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "falta revisar depósitos duplicados." } },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 15 } },
        { type: "message_stop" },
      ]));
    }
  });
});
await new Promise((r) => fake.listen(0, "127.0.0.1", r));
const fakeUrl = `http://127.0.0.1:${fake.address().port}`;

// ---- start the app ----
const start = (extraEnv = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(here, "..", "dist", "cerebro.mjs"), "--app", "--puerto", "0", "--nombre", "Ana", "--vault", `Pruebas=${vault}`], {
      env: { ...process.env, CEREBRO_CONFIG: config, CEREBRO_ANTHROPIC_URL: fakeUrl, ANTHROPIC_API_KEY: "", ...extraEnv },
      stdio: ["ignore", "ignore", "pipe"],
    });
    let log = "";
    child.stderr.on("data", (d) => {
      log += d;
      const m = /lista en (http:\/\/[^\s]+)/.exec(log);
      if (m) {
        const k = /clave=([\w-]+)/.exec(readFileSync(path.join(config, "enlace.txt"), "utf8"));
        assert.ok(!log.includes(k[1]), "la clave no debe aparecer en el registro");
        resolve({ child, base: m[1], key: k[1], log: () => log });
      }
    });
    child.on("exit", (code) => reject(new Error(`la app terminó (${code}): ${log}`)));
  });

let passed = 0;
const check = async (label, fn) => {
  await fn();
  passed++;
  console.log(`✓ ${label}`);
};

const app = await start({ ANTHROPIC_API_KEY: "clave-falsa" });
const { base, key } = app;
let cookie = "";
const get = (p, headers = {}) => fetch(base + p, { headers: { cookie, ...headers }, redirect: "manual" });
const post = (p, body, headers = { "x-cerebro": "1" }) =>
  fetch(base + p, { method: "POST", headers: { cookie, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

try {
  await check("sin sesión no entrega notas ni la app", async () => {
    assert.equal((await get("/api/estado")).status, 401);
    assert.equal((await get("/")).status, 401);
    assert.equal((await get("/entrar?clave=incorrecta")).status, 403);
    assert.equal((await get("/icono.svg")).status, 200);
  });

  await check("el enlace de entrada abre sesión con cookie segura", async () => {
    const r = await get(`/entrar?clave=${key}`);
    assert.equal(r.status, 303);
    const set = r.headers.get("set-cookie");
    assert.match(set, /HttpOnly/);
    assert.match(set, /SameSite=Strict/);
    cookie = set.split(";")[0];
    const html = await (await get("/")).text();
    assert.match(html, /<title>Cerebro<\/title>/);
    assert.doesNotMatch(html, /\/\*JS\*\//);
    assert.match(html, /React Bits/, "aviso de licencia de React Bits");
    assert.match(html, /David Haz/, "aviso de copyright de React Bits");
    assert.ok(html.length <= 215_000, `la app pesa ${html.length} bytes; el límite es 215 000`);
    assert.equal(readFileSync(path.join(config, "enlace.txt"), "utf8").trim(), `${base}/entrar?clave=${key}`);
  });

  await check("estado, grafo, búsqueda, recientes y nota", async () => {
    const estado = await (await get("/api/estado")).json();
    assert.equal(estado.asistente, true);
    assert.equal(estado.nombre, "Ana");
    assert.equal(estado.bandeja, "Pruebas:00 Bandeja/Bandeja.md");
    const grafo = await (await get("/api/grafo")).json();
    assert.ok(grafo.nodos.length >= 7);
    assert.ok(grafo.enlaces.some(([a, b]) => a.endsWith("Tienda en línea.md") && b.endsWith("Laura.md")));
    // The brain draws projects as its big dots: the same ones the Projects view lists.
    const enGrafo = grafo.nodos.filter((n) => n.proyecto).map((n) => n.id).sort();
    const proyectos = (await (await get("/api/proyectos")).json()).proyectos.map((p) => p.id).sort();
    assert.ok(enGrafo.length > 0);
    assert.deepEqual(enGrafo, proyectos);
    const busqueda = await (await get("/api/buscar?q=conciliacion")).json();
    assert.equal(busqueda.resultados[0].titulo, "Conciliación automática");
    const recientes = await (await get("/api/recientes")).json();
    assert.ok(recientes.notas.length >= 7);
    const nota = await (await get(`/api/nota?ref=${encodeURIComponent("Tienda")}`)).json();
    assert.equal(nota.titulo, "Tienda en línea");
    assert.doesNotMatch(nota.contenido, /^---/);
    assert.equal(nota.propiedades.estado, "activo");
    assert.deepEqual(nota.adjuntos, ["Ideas/diagrama.png"]);
    assert.deepEqual(nota.rotos, ["Nota que no existe"]);
  });

  await check("sirve adjuntos aislados y bloquea rutas fuera del vault", async () => {
    const ok = await get("/api/adjunto?ruta=diagrama.png");
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("content-type"), "image/png");
    assert.match(ok.headers.get("content-security-policy"), /sandbox/);
    for (const ruta of ["../config/clave_app", ".obsidian/daily-notes.json", "/etc/passwd"]) {
      assert.equal((await get(`/api/adjunto?ruta=${encodeURIComponent(ruta)}`)).status, 400, ruta);
    }
  });

  await check("captura notas y pendientes en su sección de la Bandeja", async () => {
    assert.equal((await post("/api/capturar", { texto: "x" }, {})).status, 403, "sin cabecera x-cerebro");
    const a = await (await post("/api/capturar", { texto: "Idea: dashboard de calor", tipo: "nota" })).json();
    assert.equal(a.destino, "Pruebas:00 Bandeja/Bandeja.md");
    await post("/api/capturar", { texto: "Llamar a Laura", tipo: "tarea" });
    const text = readFileSync(path.join(vault, "00 Bandeja/Bandeja.md"), "utf8");
    assert.match(text, /## Pendientes\n- \[ \] Llamar a Laura\n\n## Notas rápidas\n- .+ · Idea: dashboard de calor\n\n## Para revisar después/);
    const vacio = await post("/api/capturar", { texto: "  " });
    assert.equal(vacio.status, 400);
  });

  await check("el asistente usa las herramientas del vault y responde en streaming", async () => {
    const r = await post("/api/preguntar", { pregunta: "¿Qué falta en la tienda?", historial: [{ rol: "asistente", texto: "hola" }, { rol: "usuario", texto: "antes" }, { rol: "asistente", texto: "ok" }] });
    assert.equal(r.headers.get("content-type"), "text/event-stream; charset=utf-8");
    const events = (await r.text()).split("\n\n").filter(Boolean).map((l) => JSON.parse(l.replace(/^data: /, "")));
    const text = events.filter((e) => e.tipo === "texto").map((e) => e.texto).join("");
    assert.equal(text, "Déjame buscar. Según [[Tienda en línea]], falta revisar depósitos duplicados.");
    assert.deepEqual(events.find((e) => e.tipo === "herramienta"), { tipo: "herramienta", nombre: "buscar_notas", resumen: 'Buscó "depósitos"' });
    assert.ok(events.find((e) => e.tipo === "tocadas").notas.includes("Pruebas:Proyectos/Tienda en línea.md"));
    assert.deepEqual(events.at(-1), { tipo: "fin", uso: { entrada: 400, salida: 35, cache: 250, busquedas: 0 } });

    assert.equal(requests.length, 2);
    const [first, second] = requests;
    assert.equal(first.headers["x-api-key"], "clave-falsa");
    assert.equal(first.headers["anthropic-version"], "2023-06-01");
    assert.equal(first.body.model, "claude-sonnet-5-5");
    assert.equal(first.body.stream, true);
    assert.equal(first.body.tools.length, 14);
    assert.ok(!first.body.tools.some((t) => t.type === "web_search_20250305"), "sin web si no se pide");
    assert.deepEqual(first.body.tools.at(-1).cache_control, { type: "ephemeral" });
    assert.match(first.body.system[0].text, /AGENTS\.md/);
    assert.match(first.body.system[0].text, /con Ana/);
    // History is trimmed to start with a user turn.
    assert.deepEqual(first.body.messages.map((m) => m.role), ["user", "assistant", "user"]);
    const result = second.body.messages.at(-1).content[0];
    assert.equal(result.type, "tool_result");
    assert.equal(result.tool_use_id, "t1");
    assert.match(result.content, /Tienda en línea/);
    assert.deepEqual(second.body.messages.at(-2).content.map((b) => b.type), ["text", "tool_use"]);
    assert.deepEqual(second.body.messages.at(-2).content[1].input, { consulta: "depósitos" });
  });
  await check("búsqueda web: pausa, devuelve los bloques intactos y cita fuentes", async () => {
    requests.length = 0;
    const r = await post("/api/preguntar", { pregunta: "¿Cómo está el clima?", web: true });
    const events = (await r.text()).split("\n\n").filter(Boolean).map((l) => JSON.parse(l.replace(/^data: /, "")));
    assert.deepEqual(events.find((e) => e.tipo === "herramienta"), { tipo: "herramienta", nombre: "web_search", resumen: 'Buscó en la web "clima Tijuana"' });
    assert.deepEqual(events.find((e) => e.tipo === "fuente"), { tipo: "fuente", titulo: "Clima TJ", url: "https://clima.example/tj" });
    assert.equal(events.filter((e) => e.tipo === "texto").map((e) => e.texto).join(""), "Hoy está soleado.");
    assert.equal(events.at(-1).uso.busquedas, 1);
    assert.equal(requests.length, 2);
    const tool = requests[0].body.tools.at(-1);
    assert.equal(tool.type, "web_search_20250305");
    assert.equal(tool.max_uses, 5);
    // After pause_turn the paused assistant message goes back exactly as received.
    const resumed = requests[1].body.messages.at(-1);
    assert.equal(resumed.role, "assistant");
    assert.deepEqual(resumed.content, [
      { type: "server_tool_use", id: "srv1", name: "web_search", input: { query: "clima Tijuana" } },
      { type: "web_search_tool_result", tool_use_id: "srv1", content: [{ type: "web_search_result", url: "https://clima.example/tj", title: "Clima TJ", encrypted_content: "SECRETO1" }] },
    ]);
  });

  await check("tareas, proyectos y resumen; marcar como hecha desde la app", async () => {
    const resumen = await (await get("/api/resumen")).json();
    assert.deepEqual(Object.keys(resumen).sort(), ["agenda", "fecha", "hoy", "tareas"]);
    assert.equal(resumen.hoy, 1, "la tarea vencida de 2020");
    const { tareas } = await (await get("/api/tareas")).json();
    assert.equal(tareas[0].texto, "Enviar reporte de errores");
    assert.equal(tareas[0].fecha, "2020-01-15");
    assert.ok(!tareas.some((t) => t.texto === "Definir objetivo"), "sin plantillas");
    const t = tareas[0];
    const marcar = await post("/api/tareas/marcar", { vault: t.vault, ruta: t.ruta, linea: t.linea, raw: t.raw, hecha: true });
    const marcada = await marcar.json();
    assert.equal(marcada.tarea.hecha, true);
    assert.match(readFileSync(path.join(vault, "Proyectos/Bot de pagos.md"), "utf8"), /- \[x\] Enviar reporte de errores/);
    const viejo = await post("/api/tareas/marcar", { vault: t.vault, ruta: t.ruta, linea: t.linea, raw: "- [ ] otra cosa", hecha: true });
    assert.equal(viejo.status, 400, "rechaza una tarea que ya cambió");
    const { proyectos } = await (await get("/api/proyectos")).json();
    assert.equal(proyectos[0].titulo, "Bot de pagos");
    assert.equal(proyectos[0].prioridad, "principal");
    assert.equal(proyectos[0].siguiente, "Probar el bot con los depósitos de octubre.");
    const conFecha = await (await post("/api/capturar", { texto: "Pagar internet", tipo: "tarea", fecha: "2099-02-02" })).json();
    assert.equal(conFecha.linea, "- [ ] Pagar internet 📅 2099-02-02");
  });

  await check("cabeceras de seguridad y límite de intentos de entrada", async () => {
    const r = await get("/");
    const csp = r.headers.get("content-security-policy");
    assert.match(csp, /script-src 'self' 'sha256-[\w+/=]+'/);
    assert.doesNotMatch(csp.match(/script-src[^;]*/)[0], /unsafe-inline/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.match(r.headers.get("permissions-policy"), /microphone=\(self\)/);
    const https = await get(`/entrar?clave=${key}`, { "x-forwarded-proto": "https" });
    assert.match(https.headers.get("set-cookie"), /; Secure/);
    for (let i = 0; i < 10; i++) await get("/entrar?clave=mala");
    assert.equal((await get(`/entrar?clave=${key}`)).status, 429);
    assert.doesNotMatch(app.log(), new RegExp(key));
  });
} finally {
  app.child.kill();
}

await check("sin llave de la API la app funciona y el asistente avisa", async () => {
  const sinLlave = await start({ ANTHROPIC_API_KEY: "" });
  try {
    const login = await fetch(`${sinLlave.base}/entrar?clave=${sinLlave.key}`, { redirect: "manual" });
    const c = login.headers.get("set-cookie").split(";")[0];
    const estado = await (await fetch(`${sinLlave.base}/api/estado`, { headers: { cookie: c } })).json();
    assert.equal(estado.asistente, false);
    const r = await fetch(`${sinLlave.base}/api/preguntar`, { method: "POST", headers: { cookie: c, "x-cerebro": "1" }, body: JSON.stringify({ pregunta: "hola" }) });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /llave de la API/);
    assert.equal(sinLlave.key, key, "la clave de entrada se conserva entre reinicios");
  } finally {
    sinLlave.child.kill();
  }
});

fake.close();
rmSync(work, { recursive: true, force: true });
console.log(`\n${passed} pruebas de la app pasaron.`);
