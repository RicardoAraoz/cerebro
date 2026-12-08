# Cerebro

[![Tests](https://github.com/RicardoAraoz/cerebro/actions/workflows/pruebas.yml/badge.svg)](https://github.com/RicardoAraoz/cerebro/actions/workflows/pruebas.yml) [![npm](https://img.shields.io/npm/v/cerebro-mcp)](https://www.npmjs.com/package/cerebro-mcp)

**English** · [Español](README.es.md)

An MCP server that connects your Obsidian vaults to Claude or Codex. Your assistant can search your notes, read them with their full link context and write to them, without Obsidian being open.

It is the first piece of a "second brain": **memory**. The next pieces (search by meaning, voice and proactive reminders) build on top of it.

![Cerebro web app home screen: a 3D brain of your notes with projects as the big dots, quick capture, today's tasks, projects and recent notes](docs/app.png)

> By default the tool names and the assistant's instructions are in Spanish. Add `--idioma en` to the server command to get English names, descriptions and arguments (`search_notes`, `read_note`, …); tool results and the web app stay in Spanish. Notes can be in any language.

## What your assistant can do

| Tool | With `--idioma en` | What it does |
|---|---|---|
| `buscar_notas` | `search_notes` | Searches titles, aliases, tags, headings and text. Ignores accents and case, tolerates typos, and filters by tag or folder. |
| `leer_nota` | `read_note` | Reads a note by path, title or alias, with its tags, outgoing links, broken links and backlinks. |
| `notas_relacionadas` | `related_notes` | Finds what is connected to a note: links in both directions, shared links and shared tags. |
| `notas_recientes` | `recent_notes` | What changed in the last few days. |
| `listar_etiquetas` | `list_tags` | Every tag and how many notes use it. |
| `listar_carpeta` | `list_folder` | The vault's folder structure. |
| `listar_vaults` | `list_vaults` | The connected vaults. |
| `crear_nota` | `create_note` | Creates a note with tags and properties. **Never overwrites** an existing one. |
| `anexar_a_nota` | `append_to_note` | Appends text to the end of a note or inside a section (for example under "To do"). |
| `editar_nota` | `edit_note` | Changes an exact fragment of a note. If the fragment appears more than once, it refuses to guess. |
| `nota_diaria` | `daily_note` | Reads or appends to your daily note, following the folder, date format and template set in Obsidian. |
| `listar_tareas` | `list_tasks` | Your open tasks (`- [ ]`) across all notes, with their dates: `📅 2026-10-20`, `[due:: 2026-10-20]`, `@2026-10-20` or the daily note's date. Templates are skipped. |
| `listar_proyectos` | `list_projects` | Your projects (`tipo: proyecto`, notes in a Projects folder, or a "Ficha del proyecto" note), with priority, status and next step. |
| `marcar_tarea` | `complete_task` | Marks a task as done or reopens it, without touching the rest of the note. |

The server also gives the assistant usage instructions: search your notes before answering about your projects, and cite them as `[[Title]]`.

### Per-vault rules with AGENTS.md

If a vault has an `AGENTS.md` at its root, the assistant reads it before writing and follows its rules: where to capture ideas, which notes to read first and which pages not to edit by hand. Those rules take priority over Cerebro's. Without `AGENTS.md`, quick captures go to the daily note; if Obsidian has no daily notes configured either, Cerebro won't create loose files at the root and the assistant asks where to save.

Links to PDFs, images, spreadsheets and other files are recognized as attachments, not broken links.

## Safety

- It only reads and writes `.md` files **inside** the vaults you give it. It rejects paths with `..`, absolute paths and symlinks that point outside.
- It never touches hidden folders such as `.obsidian`.
- **There is no delete tool.** The worst that can happen is an edit, and Obsidian keeps history with its "File recovery" plugin.
- Writes are atomic, so an interrupted save never leaves a half-written note.
- `--solo-lectura` turns off all writing.

Everything runs on your computer. Notes only leave it when the assistant reads them to answer you, like any other text you share with it.

## The app

Besides the MCP server, Cerebro includes a web app to use your second brain from your Mac or your phone:

- **Ask**, by typing or by voice. The assistant searches and reads your notes with the same tools, follows each vault's `AGENTS.md` and cites its sources as links you can open.
- **Shortcuts** under the text box: summarize a note (with the next step), create a task (with an optional date), search the web, plan a trip, and capture to your inbox.
- **Today, Agenda and Tasks**: what is overdue and due today, the next 7 days and every open task, grouped by note. Mark them done with one tap, also from inside the note, and undo.
- **Projects**: cards with priority, status, next step and open tasks.
- **Search** across all your vaults with ⌘K, filtered by vault.
- **See your brain** in 3D: drag to turn it, scroll or pinch to zoom, and open it full screen. Every bright dot is a note you can tap to open; the big ringed dots are your projects, each with its notes around it, and each vault has its own region. A note lights up when the assistant reads it.
- **Listen** to answers out loud with the speaker button.

### Install it on your Mac

The app installer is not in the npm package, so clone the repository first:

```bash
git clone https://github.com/RicardoAraoz/cerebro.git ~/dev/cerebro
~/dev/cerebro/instalar-app.sh --nombre Ana \
  --vault "Personal=$HOME/Notes/Personal" \
  --vault "Work=$HOME/Notes/Work"
```

The installer:

1. Checks that it can read your vaults.
2. Asks for your Claude API key and stores it in `~/.config/cerebro/anthropic_key`, readable only by you. Without a key the app still works, but the assistant is off.
3. Keeps the app running in the background and starts it automatically when you log in.
4. If you have Tailscale, it publishes the app over HTTPS to your own devices only and gives you the link for your phone. HTTPS is required for the phone's browser to allow voice input.

The app listens only on `127.0.0.1` and asks for a key the first time you open it on each device; the sign-in link includes it. If you lose it, it is in `~/.config/cerebro/enlace.txt`.

### Security

- The key is never written to the app's log. If you think someone saw your link, create a new key: delete `~/.config/cerebro/clave_app` and restart the app with `launchctl kickstart -k gui/$(id -u)/local.cerebro.app`. Every device will need the new link.
- Through Tailscale, only devices in your own tailnet can reach the app, and they still need the key.
- The assistant treats the text of your notes and of web pages as data, not as orders. Still, if you clip pages from the internet into your vault, install the app with `--solo-lectura` so the assistant cannot change notes.
- What leaves your computer and how to report a problem: see [SECURITY.md](SECURITY.md).

If your vaults live in Desktop or Documents, macOS asks for permission before a background service can read them. The installer detects this, opens the right setting and tells you which path to add under "Full Disk Access".

To remove it: `~/dev/cerebro/instalar-app.sh --desinstalar`. Your notes and settings are left untouched.

### Assistant cost

Each question uses the Claude API with the `claude-sonnet-5-5` model, billed per use to your account. Instructions and tools are sent with prompt caching, so follow-up questions cost less. To use another model, add `--modelo` to the app command.

Web search and trip planning turn on Claude's web search for that question only. Each search costs about one US cent ($10 per 1,000) plus tokens, with at most 5 searches per question.

## Installation

You need Node.js 22 or newer. Check with `node --version`.

Cerebro is on npm as [`cerebro-mcp`](https://www.npmjs.com/package/cerebro-mcp). Check that it reads your vault:

```bash
npx -y cerebro-mcp --vault "Work=$HOME/path/to/your/vault" --revisar
```

It shows how many notes, tags and broken links it found. `npx` downloads it the first time and reuses it afterwards; it is a single file with no dependencies.

For several vaults, repeat `--vault` with a different name for each: `--vault "Work=/path/one" --vault "Personal=/path/two"`.

### Claude Code

```bash
claude mcp add --transport stdio --scope user cerebro -- \
  npx -y cerebro-mcp --vault "Work=$HOME/path/to/your/vault"
```

Check with `claude mcp list` (it should say `✔ Connected`) or with `/mcp` inside a session.

### Codex

Add this to `~/.codex/config.toml`:

```toml
[mcp_servers.cerebro]
command = "npx"
args = ["-y", "cerebro-mcp", "--vault", "Work=/Users/YOUR_USER/path/to/your/vault"]
```

### Claude Desktop

The desktop app doesn't always see the same PATH as your terminal, especially if you installed Node with Homebrew or nvm, so `npx` may not work there. Install Cerebro globally and use full paths instead:

```bash
npm install -g cerebro-mcp
which node                                     # the "command" below
echo "$(npm root -g)/cerebro-mcp/dist/cerebro.mjs"   # the first "args" entry
```

Open `~/Library/Application Support/Claude/claude_desktop_config.json` and add:

```json
{
  "mcpServers": {
    "cerebro": {
      "command": "/opt/homebrew/bin/node",
      "args": ["/opt/homebrew/lib/node_modules/cerebro-mcp/dist/cerebro.mjs", "--vault", "Work=/Users/YOUR_USER/path/to/your/vault"]
    }
  }
}
```

Replace both paths with what those two commands printed, and restart Claude Desktop after saving. To update later, run `npm update -g cerebro-mcp`.

### Vaults synced with iCloud

If your vault is in an iCloud-synced folder (Desktop or Documents with "Optimize Mac Storage"), macOS may keep some notes only in the cloud. The first scan then has to download them and can take minutes. Cerebro answers the MCP client right away and indexes in the background, so the connection doesn't time out; tools wait for the index. To keep it fast, right-click the vault folder in Finder and choose **Keep Downloaded**.

## Try it

Ask your assistant things like:

- "What do I have written about the online store project?"
- "Which notes relate to my voice assistant idea?"
- "Add to today's note, under To do: call Laura on Monday."
- "Summarize what changed in my notes this week."
- "What is overdue and what is due this week?"
- "Mark the task to call the bank as done."
- "Create a note in Ideas with what we just discussed and link it to related notes."

## Search quality

`npm run evals` asks 36 fixed questions about a fictional 40-note vault (`evals/vault/`) through the real MCP server and checks where the right note lands. Current keyword search:

| Question type | Questions | Right note 1st | In top 5 | MRR |
|---|---|---|---|---|
| Same words as the note | 12 | 100 % | 100 % | 1.00 |
| Typos | 7 | 100 % | 100 % | 1.00 |
| English question, Spanish note | 7 | 57 % | 71 % | 0.64 |
| Same meaning, other words | 10 | 0 % | 20 % | 0.07 |
| **Total** | 36 | 64 % | 72 % | 0.67 |

Keyword search is reliable when you use the note's words, even with typos, but it misses questions asked with other words. That gap is what search by meaning has to close, and the same questions will measure it. Results are saved in `evals/resultados/`.

## Development

```bash
npm install
npm run typecheck   # type-checks the code
npm run build       # builds dist/cerebro.mjs
npm test            # 27 end-to-end tests: a real MCP client, and the app against a mocked API
npm run evals       # search quality on the fictional vault
```

To release to npm: raise the version in `package.json` and `src/index.ts`, then `npm run build && npm test && npm publish`. Run the build and tests by hand: `.npmrc` turns off lifecycle scripts, so `prepublishOnly` would not run. Publishing asks you to confirm with two-factor authentication. The package holds only the bundled `dist/cerebro.mjs`, with no runtime dependencies.

The code lives in `src/` (the app in `src/app/`, its interface in `src/app/cliente/`):

- `markdown.ts` parses frontmatter, tags, links, headings and tasks.
- `agenda.ts` gathers dated tasks and projects.
- `vault.ts` indexes the vault, resolves links the way Obsidian does and writes safely.
- `tools.ts` defines the MCP tools.
- `index.ts` is the command line.

The brain's shape (`src/app/cliente/forma-cerebro.ts`) is a point cloud modelled with Blender by `scripts/forma-cerebro.py`. The file is committed, so building does not need Blender; run the script only to change the shape.

The index lives in memory and updates itself: on each request it checks which files changed and re-reads only those, so edits made in Obsidian show up immediately. With 5,000 notes it starts in about a second and a half and answers in milliseconds.

## License

[MIT](LICENSE)
