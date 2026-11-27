# Architecture and file ownership

One terminal process starts the local HTTP server, OneBot v11 reverse WebSocket endpoint and job worker. The browser UI calls the same process over loopback. CPU-heavy rendering runs in a worker thread so message handling and monitoring remain responsive.

| Path | Purpose | Git |
|---|---|---|
| `src/core/decode/` | AES-CBC, MessagePack, normalized response model | tracked |
| `src/core/report/` | data extraction, SVG overlays, image composition, exports | tracked |
| `src/bot/onebot/` | protocol frames, API correlation, file transfer | tracked |
| `src/bot/` | commands, jobs, reminders, reply policy | tracked |
| `src/db/` | migrations and typed repositories | tracked |
| `src/server/` | local HTTP API and UI hosting | tracked |
| `src/web/` | browser pages: overview, users, tasks, settings, logs, OneBot debug | tracked |
| `src/observability/` | structured logger and event stream | tracked |
| `config/` | safe example configuration and schema; local overrides ignored | examples tracked |
| `assets/` | versioned maps/icons/master data; large images in Git LFS | tracked/LFS |
| `private/runtime/jobs/` | uploaded captures, reports, job metadata | ignored |
| `private/runtime/state/` | SQLite state and migrations applied at runtime | ignored |
| `private/cache/` | derived thumbnails, downloaded temp files | ignored |
| `private/logs/` | communication and application logs | ignored |
| `private/local.json` | portable personal defaults and optional Bot token | ignored |
| `logs/` | rotating JSONL logs | ignored |
| `tests/` | unit, fixture and integration tests; synthetic fixtures only | tracked |
| `docs/` | architecture, operations, migration checks | tracked |
| `dist/`, `node_modules/` | compiled and installed dependencies | ignored |

The authoritative runtime record for each job will be a SQLite row with state `queued`, `downloading`, `decoding`, `rendering`, `sending`, `completed`, or `failed`. Files in `private/runtime/jobs/<id>/` are artifacts; the UI reads job state from the database. User pages aggregate existing stamina and converter records by QQ number and allow validated edits through service methods. No raw SQL editor is exposed.

The OneBot debug page will offer named actions and a raw action/params request editor. It will show request, response, duration and error, with a local-only access boundary and an audit event. The app listens on `127.0.0.1` by default. Any future non-loopback binding requires authentication.

Logging uses JSONL on disk (timestamp, level, component, event, jobId, qq, groupId, durationMs, message, error). Terminal output is concise and colored by level: DEBUG gray, INFO blue/green, WARN yellow, ERROR red. Secret tokens and file Base64 payloads are redacted. UI log filtering uses the structured fields rather than parsing colored text.

## Source data during migration

The Python project is a read-only comparison source. Personal settings and generated data live under the ignored `private/` directory. The final Node project must own its required assets and run without Python or the original repository. Generated user data must never be copied into Git fixtures.
