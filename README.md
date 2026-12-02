# T¹ Teraz

> Not everything at once. You've got it in Teraz.

*[Polska wersja](README.pl.md)*

**Teraz** (Polish for “now”) is a private, local-first app for reminders, due dates and everyday priorities.
It works offline, with no account and no telemetry. Your data stays on your device; optional sync goes through
a server you run yourself, which only ever sees encrypted records.

**Status: early working version (0.2.x), used daily by the author.** The interface is in Polish.
There are no published builds yet — see [Running](#running).

## Features

- **Reminders as notes** — a title (or just text: the first line becomes the title), an optional description
  and an optional due date picked from an accessible calendar. Edit, delete, copy — always with *Undo*.
- **“Na teraz” (“For now”)** — a short, hand-picked list of priorities in your own order. The app never adds
  anything there by itself. Can be switched off in Settings.
- **“7 dni” (“7 days”)** — overdue items, the next 7 days grouped by day, then items without a date.
- **Recurring tasks** — fixed schedules (every N days/weeks/months, chosen weekdays) or “N after completion”,
  calendar months rather than day counts, each completion kept separately in History.
- **History** — completed items with search and *Restore*.
- **Backups** — export and import (with a preview, atomic), plain or encrypted.
- **Security** — optional encryption of the local database (password, recovery code), PIN lock.
- **Sync (optional)** — between your own devices through your own CouchDB server, reachable only inside a private
  network (e.g. Tailscale). Every record is encrypted on the device before it leaves; conflicts are never resolved
  silently — both versions are kept and you choose.
- **Android** — the same app packaged with Capacitor (no Google services, no cloud backup of app data).

## Running

Requirements: a modern browser; [Node.js](https://nodejs.org/) for the local server.

```bash
node scripts/serve-local.mjs 8173
```

- App: http://localhost:8173/app/
- Tests: http://localhost:8173/tests/ (the page title shows `PASS n/n`)

The server listens only on the loopback interface (127.0.0.1 and ::1) and serves only `app/` and `tests/`.
On Windows you can also use `scripts/serve.ps1`; `scripts/teraz-autostart.vbs` starts the server at login.

**Android:** `android-app/` contains the Capacitor project (`npm run sync`, then a Gradle release build signed
with your own key — signing settings are read from a file outside the repository).

**Sync server:** see [docs/projekt-synchronizacja.md](docs/projekt-synchronizacja.md) (in Polish) — CouchDB bound
to localhost, exposed only over HTTPS inside a private network, a separate account per device.

## Documentation (in Polish)

- [docs/plan.md](docs/plan.md) — stages and decisions
- [docs/adr/](docs/adr/) — architecture decisions: architecture, data model, sync direction, security
- [docs/format-kopii.md](docs/format-kopii.md) — backup file format
- `docs/projekt-*.md` — technical designs (recurring tasks, encrypted backups, Android, sync)
- [docs/pomysly-na-pozniej.md](docs/pomysly-na-pozniej.md) — ideas for later

Manual acceptance checklists used during development are kept in the private development repository.

## Principles

- No external dependencies until really needed (the one runtime library is PouchDB, vendored with its license).
- User content is inserted only via `textContent`; strict Content Security Policy; no network requests other than
  the app's own files and, when enabled, your own sync server.
- Every stage passes automated tests and the author's manual acceptance before it counts as done.

## How it is made

The product design, decisions and acceptance of every stage belong to the author. Code, tests and documentation are
written in collaboration with the AI assistant Claude (Anthropic) in Claude Code; larger changes are additionally
reviewed by Codex (OpenAI), and the author decides on every review finding.

## License

Copyright (C) 2026 Anna Kozłowska. Licensed under **GPL-3.0-or-later** — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
