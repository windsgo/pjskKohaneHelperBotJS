# MySekai Bot · Node.js migration

Independent TypeScript implementation of the MySekai decoder, report renderer, OneBot v11 bot and local administration UI. The Python project remains the comparison baseline during migration; this project does not invoke Python at runtime.

## Current milestone

Implemented: AES-CBC/MessagePack decoding, report data extraction, five-image drawing, `1+1` / `1+4` / `stitched` exports, PNG/JPG/WebP, OneBot reverse-WebSocket transport, group/private file job processing, common commands, persistent timers, and a local browser administration preview. The sample capture yields site totals 194 / 167 / 226 / 74 and renders four 1280×1080 maps. Type checks and simulated protocol/render/admin API tests pass.

Pending: final image parity review against a working Python baseline, real NapCat/OpenQQ end-to-end verification, exact behavior review for every older Bot command, and production handover. The browser edits the new project's own SQLite file. A one-time snapshot of the old state has been imported for testing, but changes in the old Bot do not automatically sync. Do not connect both services to the same live QQ account simultaneously.

## Try the renderer

Requires Node.js 24+ and Git LFS for a fresh clone. From this folder:

```bat
npm ci
npm run check
npm test
npm run report -- private/runtime/fixtures/demo.bin --mode 1+4 --format png --output private/runtime/report-preview
```

The sample binary is a local ignored file. Supply your own capture if it is absent. The report command reads `assets/` and `masterdata/` in this project by default. Supported options: `--assets DIR`, `--output DIR`, `--mode 1+1|1+4|stitched`, `--format png|jpg|webp`, `--dpi NUMBER`, `--quality 1..100`.

Keep personal settings and generated data together in the ignored `private/` folder. Copy `config/example.json` to `private/local.json` and set `defaultOwners` and `defaultHeartbeatGroup` before first use. The folder also contains `runtime/state/` (SQLite), `runtime/jobs/` (uploaded files and reports), `runtime/fixtures/`, `runtime/report-preview/`, `cache/`, and `logs/`. Copy the whole `private/` folder when moving the Bot to another computer. Never force-add it to Git.

The overview shows the sender name, QQ number, and uploaded filename for Bot jobs. For local reports, the filename defaults to the input basename; optionally pass `--sender-qq 123456789 --sender-name 昵称 --filename 原始文件名`.

## Local browser preview

The project version starts at `v1.0.0`. `/状态` and periodic online reports show the `khn_bot` version from `package.json`, plus Bot runtime duration. To increment only the patch number (for example, `1.0.0` → `1.0.1`), run `npm run version:patch`. This updates both `package.json` and `package-lock.json`; review and commit those files when releasing. The command does not create a Git tag or push to GitHub. Restart the Bot after a version change so replies use the new version.

```bat
npm run start
```

Open `http://127.0.0.1:8765/`. OneBot v11 reverse WebSocket path: `ws://127.0.0.1:8765/onebot/v11/ws`. The service binds to loopback only. Set `SEKAI_PORT` before startup to choose another port; `SEKAI_BOT_TOKEN` optionally requires a matching OneBot token. Ctrl+C closes the service. The overview, user editor, task list, settings, structured logs and OneBot debug page are available. The debug page sends real actions when a protocol client is connected.

The dashboard has separate user, group, and global settings pages. User and group lists open individual detail pages for editing; names are saved from OneBot events and can be refreshed on the detail page. The global page controls the online report group (0 disables delivery), report interval in minutes, and the QQ numbers allowed to change global switches through bot commands. Enter one owner QQ number per line and keep at least one. Initial owner and report group defaults come from the ignored `private/local.json`; later dashboard changes persist in the private SQLite database. Task details display output images while their job cache exists; logs can be filtered by level. `/火`, `/转换器`, and other bare command names show their detailed usage; `/状态` includes protocol, version, platform, duration, and online state when available.

The dashboard refreshes when the server pushes task or log events and also checks the visible page every 15 seconds. Search fields and log filters remain in place during refresh; pages with an active edit field wait until editing stops.

Timer commands accept precise remaining time: `/火 记录 23 12:34` means 12 minutes 34 seconds until the next stamina point; `/转换器 -time 21:59` and `/转换器 -time 21:59:08` mean hours:minutes and hours:minutes:seconds. Plain numbers still mean minutes for stamina and hours for the converter.

Communication log entries include message content, QQ number and latest known nickname, plus group number and name when applicable. The **人员日志** page groups recognized commands, accepted capture jobs, job results, and delivered reminders by QQ number. These action records persist in the SQLite database across restarts; ordinary chat messages appear only in the daily runtime log. If a group name is not included in a OneBot event, the Bot retrieves it when possible and the log API fills older entries from the latest saved profile.

The user list shows converter time remaining as `hours:minutes` and can sort by latest valid user interaction, nickname, QQ number, or first appearance. First appearance is persisted in the database; for records created before this field existed, the first known profile or job timestamp is used when available. Reminder messages initiated by the Bot do not count as user interactions.
The Bot task chain and natural-time reminder poller are implemented and tested with simulated OneBot events. Live protocol compatibility and QQ image delivery still need validation before switching the production reverse WebSocket connection.

## Import existing data

With the old Bot stopped, run once before switching production traffic:

```bat
npm run import:legacy -- "C:\path\to\old-project\runtime\state"
```

This reads the old `stamina.sqlite3` and `group_settings.sqlite3`, preserves reminder timestamps and sent flags, and writes to `private/runtime/state/bot.sqlite3`. A copy of the previous target is saved beside it. The import is a snapshot, not ongoing synchronization; do it again at final cutover if the old Bot has continued to run.

## Migration order

1. Fix the input fixture and expected decoded data / report metadata.
2. Port AES-CBC + MessagePack decoding and report data extraction.
3. Port the five-image renderer; compare dimensions, resource totals, map positions and visual output against the Python baseline.
4. Port SQLite stores, timers, OneBot reverse WebSocket and delivery behavior.
5. Add local web administration and complete end-to-end tests.

The application is not ready for production until all gates in [docs/MIGRATION.md](docs/MIGRATION.md) pass.

## Repository

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for folder ownership, runtime files and Git policy. Keep the Python repository and this repository independent. Do not commit captured user data, SQLite databases or logs.
