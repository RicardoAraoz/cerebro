// Builds the browser app into one HTML string, then bundles the server into dist/cerebro.mjs.
import { build, transform } from "esbuild";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const cliente = path.join(root, "src/app/cliente");

const js = await build({
  entryPoints: [path.join(cliente, "main.ts")],
  bundle: true,
  minify: true,
  format: "iife",
  platform: "browser",
  target: ["es2020", "safari15"],
  write: false,
  legalComments: "none",
});
const script = js.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
// Minified; /*! comments (license notices) are kept.
const css = (await transform(await readFile(path.join(cliente, "estilos.css"), "utf8"), { loader: "css", minify: true, legalComments: "inline" })).code;
const html = (await readFile(path.join(cliente, "index.html"), "utf8"))
  .replace("/*CSS*/", () => css)
  .replace("/*JS*/", () => script);
const icon = await readFile(path.join(cliente, "icono.svg"), "utf8");
const png = (await readFile(path.join(cliente, "icono-180.png"))).toString("base64");
const manifest = JSON.stringify({
  name: "Cerebro",
  short_name: "Cerebro",
  lang: "es",
  start_url: "/",
  display: "standalone",
  background_color: "#060a18",
  theme_color: "#060a18",
  icons: [
    { src: "/icono.svg", sizes: "any", type: "image/svg+xml" },
    { src: "/icono-180.png", sizes: "180x180", type: "image/png" },
  ],
});
await writeFile(
  path.join(root, "src/app/recursos.generated.ts"),
  `// Generado por scripts/build.mjs. No editar a mano.\n` +
    `export const APP_HTML = ${JSON.stringify(html)};\n` +
    // Hash of the inline script, so the page's CSP can allow it without 'unsafe-inline'.
    `export const APP_SCRIPT_HASH = ${JSON.stringify(`sha256-${createHash("sha256").update(script).digest("base64")}`)};\n` +
    `export const APP_ICON = ${JSON.stringify(icon)};\n` +
    `export const APP_ICON_PNG = ${JSON.stringify(png)};\n` +
    `export const APP_MANIFEST = ${JSON.stringify(manifest)};\n`,
);

await build({
  entryPoints: [path.join(root, "src/index.ts")],
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  outfile: path.join(root, "dist/cerebro.mjs"),
  banner: { js: '#!/usr/bin/env node\nimport{createRequire as __cr}from"node:module";const require=__cr(import.meta.url);' },
  logLevel: "warning",
});
console.log(`dist/cerebro.mjs listo (app: ${(html.length / 1024).toFixed(0)} KB)`);
