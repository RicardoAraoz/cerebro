// Measures buscar_notas against a fixed set of questions over the fictional vault in evals/vault.
// It goes through the real MCP server, so it measures what an assistant actually sees.
//
//   npm run evals                 → prints the table and writes evals/resultados/palabras.json
//   npm run evals -- --nombre X   → writes evals/resultados/X.json (to compare another search method)
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const vault = path.join(here, "vault");
const nameArg = process.argv.indexOf("--nombre");
const name = nameArg > 0 ? process.argv[nameArg + 1] : "palabras";
const LIMIT = 10;

const { preguntas } = JSON.parse(readFileSync(path.join(here, "preguntas.json"), "utf8"));
const countNotes = (dir) =>
  readdirSync(dir).reduce((n, f) => {
    const full = path.join(dir, f);
    return n + (statSync(full).isDirectory() ? countNotes(full) : f.endsWith(".md") ? 1 : 0);
  }, 0);

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(here, "..", "dist", "cerebro.mjs"), "--vault", `Evals=${vault}`, "--solo-lectura"],
  stderr: "pipe",
});
const client = new Client({ name: "evals", version: "1" });
await client.connect(transport);

const results = [];
for (const p of preguntas) {
  const r = await client.callTool({ name: "buscar_notas", arguments: { consulta: p.consulta, limite: LIMIT } });
  const text = r.content.map((c) => c.text).join("\n");
  // Each hit reads "1. [[Title]] — ruta/de/la/nota.md · hace 2 h · #tags".
  const paths = [...text.matchAll(/^\d+\. \[\[.*?\]\] — (.+?\.md) ·/gm)].map((m) => m[1]);
  const index = paths.findIndex((found) => p.esperadas.includes(found));
  results.push({ ...p, rango: index >= 0 ? index + 1 : null, primero: paths[0] ?? null });
}
await client.close();

const summarize = (rows) => ({
  preguntas: rows.length,
  acierto1: rows.filter((r) => r.rango === 1).length / rows.length,
  acierto5: rows.filter((r) => r.rango && r.rango <= 5).length / rows.length,
  mrr: rows.reduce((s, r) => s + (r.rango ? 1 / r.rango : 0), 0) / rows.length,
});
const types = [...new Set(preguntas.map((p) => p.tipo))];
const byType = Object.fromEntries(types.map((t) => [t, summarize(results.filter((r) => r.tipo === t))]));
const total = summarize(results);

const pct = (x) => `${Math.round(x * 100)} %`.padStart(6);
console.log(`Búsqueda "${name}" · ${countNotes(vault)} notas · ${results.length} preguntas · primeros ${LIMIT} resultados\n`);
console.log("Tipo             Preguntas  Acierto@1  Acierto@5    MRR");
for (const [t, s] of [...Object.entries(byType), ["total", total]])
  console.log(`${t.padEnd(16)} ${String(s.preguntas).padStart(9)}  ${pct(s.acierto1)}     ${pct(s.acierto5)}   ${s.mrr.toFixed(2)}`);
const misses = results.filter((r) => r.rango !== 1);
if (misses.length) {
  console.log("\nNo quedaron en primer lugar:");
  for (const r of misses)
    console.log(`  [${r.tipo}] "${r.consulta}" → ${r.rango ? `lugar ${r.rango}` : "no aparece"}${r.primero ? ` (salió primero: ${r.primero})` : " (sin resultados)"}`);
}

const out = path.join(here, "resultados");
mkdirSync(out, { recursive: true });
writeFileSync(
  path.join(out, `${name}.json`),
  `${JSON.stringify({ metodo: name, notas: countNotes(vault), limite: LIMIT, total, porTipo: byType, detalle: results }, null, 2)}\n`,
);
console.log(`\nGuardado en evals/resultados/${name}.json`);
