# Cerebro

[![Pruebas](https://github.com/RicardoAraoz/cerebro/actions/workflows/pruebas.yml/badge.svg)](https://github.com/RicardoAraoz/cerebro/actions/workflows/pruebas.yml) [![npm](https://img.shields.io/npm/v/cerebro-mcp)](https://www.npmjs.com/package/cerebro-mcp)

[English](README.md) · **Español**

Servidor MCP que conecta tus vaults de Obsidian a Claude o Codex. Con él, tu asistente puede buscar en tus notas, leerlas con todo su contexto de enlaces y escribir en ellas, sin que Obsidian tenga que estar abierto.

Es la primera pieza del segundo cerebro: la **memoria**. Las siguientes (búsqueda por significado, voz y proactividad) se construyen encima de esta.

![Inicio de la app web de Cerebro: cerebro 3D de tus notas con los proyectos como puntos grandes, captura rápida, pendientes de hoy, proyectos y notas recientes](docs/app.png)

## Qué puede hacer tu asistente

| Herramienta | Para qué sirve |
|---|---|
| `buscar_notas` | Búsqueda en títulos, alias, etiquetas, encabezados y texto. Ignora acentos y mayúsculas y tolera errores de dedo. Filtra por etiqueta o carpeta. |
| `leer_nota` | Lee una nota por ruta, título o alias, con sus etiquetas, a qué notas enlaza, qué enlaces están rotos y qué notas la enlazan (backlinks). |
| `notas_relacionadas` | Encuentra lo conectado a una nota: enlaces en ambos sentidos, enlaces en común y etiquetas en común. |
| `notas_recientes` | Lo que cambió en los últimos días. |
| `listar_etiquetas` | Todas las etiquetas y cuántas notas usan cada una. |
| `listar_carpeta` | La estructura de carpetas del vault. |
| `listar_vaults` | Los vaults conectados. |
| `crear_nota` | Crea una nota con etiquetas y propiedades. **Nunca sobrescribe** una existente. |
| `anexar_a_nota` | Agrega texto al final de una nota o dentro de una sección (p. ej. bajo "Pendientes"). |
| `editar_nota` | Cambia un fragmento exacto de una nota. Si el fragmento aparece más de una vez, se niega a adivinar. |
| `nota_diaria` | Lee o agrega a tu nota diaria. Respeta la carpeta, el formato de fecha y la plantilla que configuraste en Obsidian. |
| `listar_tareas` | Tus pendientes (`- [ ]`) de todas las notas, con su fecha: `📅 2026-10-20`, `[due:: 2026-10-20]`, `@2026-10-20` o la fecha de la nota diaria. Ignora las plantillas. |
| `listar_proyectos` | Tus proyectos (`tipo: proyecto`, notas en una carpeta Proyectos o la "Ficha del proyecto"), con prioridad, estado y siguiente paso. |
| `marcar_tarea` | Marca una tarea como hecha o la reabre, sin tocar el resto de la nota. |

Además, el servidor le da al asistente instrucciones de uso: buscar en tus notas antes de responder sobre tus proyectos y citarlas como `[[Título]]`.

### Reglas por vault con AGENTS.md

Si un vault tiene un `AGENTS.md` en la raíz, el asistente lo lee antes de escribir y sigue sus reglas: dónde capturar ideas, qué notas leer primero y qué páginas no editar a mano. Esas reglas mandan sobre las de cerebro. Sin `AGENTS.md`, las capturas van a la nota diaria; y si Obsidian tampoco tiene notas diarias configuradas, cerebro no crea archivos sueltos en la raíz y el asistente te pregunta dónde guardar.

Los enlaces a PDFs, imágenes, hojas de cálculo y otros archivos se reconocen como adjuntos, no como enlaces rotos.

## Seguridad

- Solo lee y escribe archivos `.md` **dentro** de los vaults que le indiques. Rechaza rutas con `..`, rutas absolutas y enlaces simbólicos que apunten fuera.
- No toca carpetas ocultas como `.obsidian`.
- **No tiene herramienta para borrar.** Lo peor que puede pasar es una edición, y Obsidian guarda historial con el plugin "Recuperación de archivos".
- Escribe de forma atómica, así que un corte a medio guardar no deja una nota a la mitad.
- Con `--solo-lectura` desactivas toda escritura.
- Con `--idioma en` las herramientas se publican en inglés (`search_notes`, `read_note`, …), con descripciones y argumentos en inglés; los resultados siguen en español. Sirve para asistentes o personas que trabajan en inglés.

Todo corre en tu computadora. Las notas solo salen de ella cuando el asistente las lee para contestarte, igual que cualquier otro texto que le compartes.

## La app

Además del servidor MCP, cerebro trae una app web para usar tu segundo cerebro desde la Mac o el celular:

- **Preguntar**, por escrito o dictando. El asistente busca y lee tus notas con las mismas herramientas de arriba, respeta el `AGENTS.md` de cada vault y cita sus fuentes como enlaces que puedes abrir.
- **Atajos** bajo la caja de texto: *Resumir nota* (eliges la nota y te da el resumen y el siguiente paso), *Crear tarea* (con fecha opcional), *Buscar en la web*, *Planear viaje* y *Anotar en Bandeja*.
- **Hoy, Agenda y Tareas**: lo vencido y lo de hoy, los próximos 7 días y todos tus pendientes, agrupados por nota. Las marcas como hechas con un toque, también desde dentro de la nota, y puedes deshacer.
- **Proyectos**: tarjetas con prioridad, estado, siguiente paso y pendientes abiertos.
- **Buscar** en todos tus vaults con ⌘K, filtrando por vault.
- **Ver tu cerebro** en 3D: arrástralo para girarlo, usa la rueda o un pellizco para acercarte y ábrelo en pantalla completa. Cada punto brillante es una nota que puedes tocar para abrirla; los puntos grandes con anillo son tus proyectos, cada uno con sus notas alrededor, y cada vault tiene su propia zona. Una nota se enciende cuando el asistente la consulta.
- **Escuchar** las respuestas en voz alta, si activas el botón de la bocina.

### Instalarla en tu Mac

El instalador de la app no viene en el paquete de npm, así que primero clona el repositorio:

```bash
git clone https://github.com/RicardoAraoz/cerebro.git ~/dev/cerebro
~/dev/cerebro/instalar-app.sh --nombre Ana \
  --vault "Personal=$HOME/Notas/Personal" \
  --vault "Trabajo=$HOME/Notas/Trabajo"
```

El instalador:

1. Revisa que puede leer tus vaults.
2. Te pide tu llave de la API de Claude y la guarda en `~/.config/cerebro/anthropic_key`, legible solo por ti. Sin llave, la app funciona pero el asistente queda apagado.
3. Deja la app corriendo en segundo plano, con arranque automático al iniciar sesión.
4. Si tienes Tailscale, la publica con HTTPS solo para tus dispositivos y te da el enlace para el celular. El HTTPS es necesario para que el navegador del celular permita dictar.

La app escucha solo en `127.0.0.1`, y además pide una clave la primera vez que la abres en cada dispositivo; el enlace de entrada la incluye. Si lo pierdes, está en `~/.config/cerebro/enlace.txt`.

### Seguridad

- La clave nunca se escribe en el registro de la app. Si crees que alguien vio tu enlace, crea una clave nueva: borra `~/.config/cerebro/clave_app` y reinicia la app con `launchctl kickstart -k gui/$(id -u)/local.cerebro.app`. Cada dispositivo necesitará el enlace nuevo.
- Por Tailscale, solo los dispositivos de tu propia red pueden abrir la app, y aun así necesitan la clave.
- El asistente trata el texto de tus notas y de las páginas web como datos, no como órdenes. Aun así, si guardas en tu vault páginas copiadas de internet, instala la app con `--solo-lectura` para que el asistente no pueda cambiar notas.
- Qué datos salen de tu computadora y cómo reportar un problema: ve [SECURITY.md](SECURITY.md) (en inglés).

Si tus vaults están en Escritorio o Documentos, macOS pide permiso para que un servicio en segundo plano los lea. El instalador lo detecta, abre el ajuste correcto y te dice qué ruta agregar en "Acceso total al disco".

Para quitarla: `~/dev/cerebro/instalar-app.sh --desinstalar`. Tus notas y tu configuración no se tocan.

### Costo del asistente

Cada pregunta usa la API de Claude con el modelo `claude-sonnet-5-5`, que se cobra por uso a tu cuenta. Las instrucciones y las herramientas se mandan con caché, así que las preguntas seguidas cuestan menos. Para usar otro modelo, agrega `--modelo` al comando de la app.

*Buscar en la web* y *Planear viaje* activan la búsqueda web de Claude solo para esa pregunta. Cada búsqueda cuesta alrededor de un centavo de dólar ($10 por cada 1,000), además de los tokens; el asistente hace como máximo 5 por pregunta.

## Instalación

Necesitas Node.js 22 o más reciente. Revisa con `node --version`.

Cerebro está en npm como [`cerebro-mcp`](https://www.npmjs.com/package/cerebro-mcp). Comprueba que lee bien tu vault:

```bash
npx -y cerebro-mcp --vault "Trabajo=$HOME/ruta/a/tu/vault" --revisar
```

Te muestra cuántas notas, etiquetas y enlaces rotos encontró. `npx` lo descarga la primera vez y después lo reutiliza; es un solo archivo, sin dependencias.

Para varios vaults, repite `--vault` con un nombre distinto para cada uno: `--vault "Trabajo=/ruta/uno" --vault "Personal=/ruta/dos"`.

### Claude Code

```bash
claude mcp add --transport stdio --scope user cerebro -- \
  npx -y cerebro-mcp --vault "Trabajo=$HOME/ruta/a/tu/vault"
```

Verifica con `claude mcp list` (debe decir `✔ Connected`) o con `/mcp` dentro de una sesión.

### Codex

Agrega esto a `~/.codex/config.toml`:

```toml
[mcp_servers.cerebro]
command = "npx"
args = ["-y", "cerebro-mcp", "--vault", "Trabajo=/Users/TU_USUARIO/ruta/a/tu/vault"]
```

### Claude Desktop

La app de escritorio no siempre ve el mismo PATH que tu terminal, sobre todo si instalaste Node con Homebrew o nvm, así que ahí `npx` puede fallar. Instala Cerebro de forma global y usa rutas completas:

```bash
npm install -g cerebro-mcp
which node                                     # el "command" de abajo
echo "$(npm root -g)/cerebro-mcp/dist/cerebro.mjs"   # el primer valor de "args"
```

Abre `~/Library/Application Support/Claude/claude_desktop_config.json` y agrega:

```json
{
  "mcpServers": {
    "cerebro": {
      "command": "/opt/homebrew/bin/node",
      "args": ["/opt/homebrew/lib/node_modules/cerebro-mcp/dist/cerebro.mjs", "--vault", "Trabajo=/Users/TU_USUARIO/ruta/a/tu/vault"]
    }
  }
}
```

Cambia las dos rutas por lo que imprimieron esos comandos y reinicia Claude Desktop después de guardar. Para actualizarlo más adelante, corre `npm update -g cerebro-mcp`.

### Vaults sincronizados con iCloud

Si tu vault está en una carpeta que sincroniza iCloud (Escritorio o Documentos con "Optimizar almacenamiento"), macOS puede dejar algunas notas solo en la nube. El primer escaneo tiene que bajarlas y puede tardar minutos. Cerebro le contesta al cliente MCP de inmediato e indexa en segundo plano, así que la conexión no se cae; las herramientas esperan al índice. Para que siempre sea rápido, en Finder haz clic derecho en la carpeta del vault y elige **Mantener descargado**.

## Pruébalo

Pídele a tu asistente cosas como:

- "¿Qué tengo anotado sobre el proyecto de la tienda?"
- "¿Qué notas se relacionan con mi idea del asistente de voz?"
- "Anota en mi nota de hoy, bajo Pendientes: llamar a Laura el lunes."
- "Resume lo que cambió en mis notas esta semana."
- "¿Qué tengo vencido y qué vence esta semana?"
- "Marca como hecha la tarea de llamar al banco."
- "Crea una nota en Ideas con lo que acabamos de platicar y enlázala a las notas relacionadas."

## Calidad de la búsqueda

`npm run evals` hace 36 preguntas fijas sobre un vault ficticio de 40 notas (`evals/vault/`) a través del servidor MCP real, y revisa en qué lugar sale la nota correcta. La búsqueda actual, por palabras:

| Tipo de pregunta | Preguntas | Nota correcta en 1.er lugar | Entre las 5 primeras | MRR |
|---|---|---|---|---|
| Mismas palabras que la nota | 12 | 100 % | 100 % | 1.00 |
| Errores de dedo | 7 | 100 % | 100 % | 1.00 |
| Pregunta en inglés, nota en español | 7 | 57 % | 71 % | 0.64 |
| Mismo sentido, otras palabras | 10 | 0 % | 20 % | 0.07 |
| **Total** | 36 | 64 % | 72 % | 0.67 |

La búsqueda por palabras es confiable cuando usas las palabras de la nota, aun con errores de dedo, pero falla cuando preguntas con otras palabras. Ese es el hueco que debe cerrar la búsqueda por significado, y estas mismas preguntas lo van a medir. Los resultados se guardan en `evals/resultados/`.

## Para desarrollar

```bash
npm install
npm run typecheck   # revisa los tipos
npm run build       # genera dist/cerebro.mjs
npm test            # 27 pruebas de punta a punta: cliente MCP real y app con una API simulada
npm run evals       # calidad de la búsqueda sobre el vault ficticio
```

Para publicar en npm: sube la versión en `package.json` y en `src/index.ts`, y luego `npm run build && npm test && npm publish`. Corre la compilación y las pruebas a mano: `.npmrc` desactiva los scripts automáticos, así que `prepublishOnly` no correría. Publicar te pide confirmar con la verificación en dos pasos. El paquete solo lleva `dist/cerebro.mjs` ya empaquetado, sin dependencias.

El código está en `src/` (la app, en `src/app/`; su interfaz, en `src/app/cliente/`):

- `markdown.ts` lee frontmatter, etiquetas, enlaces, encabezados y tareas.
- `agenda.ts` junta tareas con fecha y proyectos.
- `vault.ts` indexa el vault, resuelve enlaces como Obsidian y escribe de forma segura.
- `tools.ts` define las herramientas MCP.
- `index.ts` es la línea de comandos.

La forma del cerebro (`src/app/cliente/forma-cerebro.ts`) es una nube de puntos modelada con Blender por `scripts/forma-cerebro.py`. El archivo está versionado, así que compilar no necesita Blender; corre el script solo para cambiar la forma.

El índice vive en memoria y se actualiza solo: en cada consulta revisa qué archivos cambiaron y vuelve a leer únicamente esos, así que lo que edites en Obsidian aparece de inmediato. Con 5,000 notas arranca en un segundo y medio y responde en milisegundos.
