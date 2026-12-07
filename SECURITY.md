# Security

## Reporting a vulnerability

Please report security problems privately through GitHub: **Security → Report a vulnerability** on this repository. Do not open a public issue. You should get an answer within 7 days.

## What Cerebro protects

- **The MCP server** runs on your computer over stdio. It only reads and writes inside the vault folders you pass with `--vault`: absolute paths, `..`, hidden folders and symlinks that leave the vault are rejected. `--solo-lectura` turns off every write.
- **The web app** listens on `127.0.0.1` only. Every page and API call needs a 192-bit random key, kept in `~/.config/cerebro/` with permissions `0600`. The session cookie is `HttpOnly` and `SameSite=Strict`, state-changing requests need a custom header, and wrong keys are limited to 10 per minute.
- **Pages** are served with a strict Content Security Policy (scripts allowed only by hash), `nosniff`, `frame-ancestors 'none'` and no referrer. Note attachments are served in a sandbox so they cannot run scripts.
- **Dependencies** are installed from the lockfile with install scripts off and a 3-day wait for new versions (`.npmrc`). CI runs `npm audit` and pins GitHub Actions by commit.

## What leaves your computer

- Questions to the assistant, and the note text it reads to answer them, go to the Claude API (Anthropic). Without an API key nothing is sent.
- With web search on, the assistant's search queries go through Claude's web search.
- The web app loads its fonts from Google Fonts.

Nothing else is sent anywhere. There is no analytics or telemetry.
