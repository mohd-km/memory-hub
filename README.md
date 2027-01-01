# Personal Agent Memory Hub

One page for tasks, background jobs and five ways to respond when an AI agent needs your input or approval. Pick up a task on another device or with another agent using the Universal Task Context Hub.

The standalone edition grew out of the daily task and approval hub in the [Digital Brain Architecture](https://brain.mohammed-km.in).

[Try the demo](https://hub.mohammed-km.in) · [More projects](https://www.mohammed-km.in/projects)

## Screenshots

![Desktop preview](docs/screenshot-desktop.png)

## What it does

- **Projects first, with a separate Notes shelf:** Work lives in projects. Everything else goes to Notes, split into `research`, `personal`, `books` and `articles`. One universal **+** creates a project, a note or a task, and every task belongs to exactly one scope (`project:<id>` or `notes:<shelf>`), so lists never leak across projects.
- **Five switchable functions per project:** Each project can turn `memory`, `research`, `build`, `network` and `operations` on or off. At least one always stays on.
- **Per-project autonomy:** Every project has `autonomy: manual | auto`, defaulting to `manual`. Background agents only act on projects that opt in. You can still run work by hand on any project.
- **Focus-only search and an inline viewer:** Search one scope at a time (`all`, `projects`, `notes`, `drive`, `notion`). Results open in a viewer slot that stays put while you move around, and an **Add to notes** modal saves a quote with its source link.
- **Stage-adaptive dashboards:** A project can carry a `dashboard.json` built from 8 typed widgets (`kpi_strip`, `stage_ladder`, `deadline_bar`, `tracker_table`, `metric_chart`, `decision_queue`, `signal_callout`, `quick_links`). Each widget can list the stages it belongs to, so the dashboard changes as the project moves from idea to launch.
- **Production resilience:** Origin checks that work behind a reverse proxy (`x-forwarded-host` against an allow list), stale-while-revalidate caching for remote search, and a wake refresh that reloads state when the app returns from an idle, hidden or offline spell.
- **Curved Ask / Modify composer toggle:** A single curved pill sits inside the message box to switch cleanly between **Ask** (question or lookup) and **Modify** (request a change), updating the input placeholder and submit label in place.
- **Structured review cards with SHA-256 receipts:** Waiting cards support multi-option review decisions with selectable store/option buttons, rounded cost and ETA metadata, pros and cons, and a deterministic **SHA-256 verification receipt** recorded when an option is selected.
- **In-app live webpage viewer overlay:** Opening linked public pages displays them inside an overlay with a **Back** bar, host label, loading indicator, and **Open in browser** link, with `Escape` and browser-back support.
- **Personal workspace under Operations & clean filters:** Top-level navigation stays focused on five tabs (`Memory`, `Research`, `Build`, `Operations`, `Network`) with Personal items organised under **Operations**, and filter pills with zero items are hidden automatically.
- **5-tab workspace & Grid/List toggle:** Projects include a Grid/List icon toggle persisted per device in `localStorage` (`mkm-projects-view-mode`) so compact list scanning on mobile and card grids on desktop survive reloads.
- **Docked Personal Council panel & Group Info tuning:** Docked chat supports a **Personal Council** room with `Auto` and explicit citizen summoning pills (`@Memory`, `@Research`, `@Build`, `@Operations`, `@Network`, `@Health`), plus a **Group Info** panel exposing each Master Agent's worldview, lessons, Reflect trigger, and persona tuning controls (powered by [Agent Council](https://council.mohammed-km.in)).
- **One-page mobile PWA with Ask and Send split:** Tasks and four Hub states (Waiting, Running, Queued, and Failed) in a layout that installs to your phone home screen. Each open task has a clear split between `Send` (hand the task to the agent to execute end to end) and `Ask` (open a question about the task without kicking off execution). Filter across sections by category pillar and contextual sub-tags, or collapse and expand all job queues from the Hub header. On phones, the top bar stays visible as you scroll.
- **Real-time SSE event stream and zero-token fast-read hook:** A bounded `liveEventRing` streams state updates over `GET /api/events/stream` (alias `GET /api/live-events`) with `Last-Event-ID` replay and periodic heartbeats. Instant status, task-count, waiting, failed-job, and provider queries answer via `GET /api/fast-read` or `POST /api/fast-read` (or `allowFastRead: true` on `/api/ask`) at zero LLM token cost.
- **Dynamic 3-state provider policy:** Manage each provider or CLI account as `Active`, `Reserve`, or `Off` (`GET /api/providers/policy`, `PATCH /api/providers/policy/:id`). Active providers run first, Reserve providers absorb failover, Off providers are never called, and the soonest quota or cooldown reset is tracked continuously.
- **Waiting hard-blocker admission, 7-day expiry, and auto-diagnosed Failed hints:** Waiting only admits hard human blockers (`spend`, `irreversible_destruction`, `outward_comms`, `auth_gate`, `high_stakes_choice`), rejects routine or optional noise, and automatically expires unresolved cards after 7 days. Failed jobs automatically classify errors (`rate_limit`, `auth`, `network`, `config`, `interrupted`, `invalid_response`) with an actionable recovery hint.
- **Unified Input Engine composer with scoped chats and custom modals:** Send questions with live delivery ticks, full-screen History, quoted replies, inline editing, text file attachments (up to 3 files, 24 KB each), and custom in-app confirmation modals with zero native browser dialogs. Opening a project or document auto-hides the Hub workspace and supports isolated scoped chats via `scopeKey`.
- **Diagnose-first failure recovery:** When a running task is interrupted by a restart or crash, the Hub guards against blind retries that could duplicate partial work. Click `Diagnose` first to check what already happened, then choose `Continue remaining`, `Mark done`, or `Retry` based on the verdict (`Already done`, `Partly done`, `Safe to retry`, or `Unclear`).
- **Five inline approval controls, grouped by action type:** Waiting cards separate into `Decisions & Codes` (`Approve` with high-contrast green confirmation and digits-only `Code` OTP input) and `Actions & Questions` (`Action` external link + Done, `Choice` option picker, and `Input` inline reply), each with a context popover, hard-blocker badge, and expiry countdown.
- **Eight-second undo and safe retries:** Deleted job cards can be restored within eight seconds, and failed jobs keep their prior context attached.
- **Embedded local engine:** Local JSON store, `fast` vs `think` complexity routing, `Answer all` depth-1 batching, and plug-and-play support for installed coding CLIs (Claude, Codex, Gemini, Antigravity) or OpenAI, Anthropic, Gemini, and local Ollama via `.env`.

## Quickstart

You need Node.js 22.12 or newer. No API keys, accounts or private services are needed for the demo.

```bash
git clone https://github.com/mohd-km/memory-hub.git
cd memory-hub
npm install
npm run demo
```

Demo mode runs locally with fictional sample data so you can explore the full workflow before connecting any provider. Open http://127.0.0.1:4173 once it starts.

To run it with your own agent:

```bash
cp .env.example .env      # or run: npm run setup
# set LLM_PROVIDER and LLM_MODEL (plus LLM_API_KEY for hosted APIs)
npm run build
npm start
npm test                  # optional: run the full test suite
```

> **Standalone server vs. showcase demo:** The local Node.js server (`npm start` or `npm run demo`) runs the task and approval hub, SSE stream, fast-read endpoint, provider failover, and context API directly on your machine. The hosted showcase at [hub.mohammed-km.in](https://hub.mohammed-km.in) and the architecture notes below illustrate how this standalone tool fits into a wider multi-app workflow.

## Set up on your PC

Run `npm run setup`, choose an installed Claude, Codex, Gemini or Antigravity (`agy`) CLI, and enter the workspace directory. Sign in to the chosen CLI separately. Then run `npm run build` and `npm start`. The wizard can also save an API key, base URL and model for fallback; with no CLI selected, it uses the API provider. An existing `.env` is replaced only if you type `overwrite`.

The runner starts the chosen CLI with its normal permissions in the selected workspace. Review its own approval and sandbox settings before using it. If a CLI fails after making changes, API fallback may run the prompt again. The API provider requires `LLM_MODEL` and any required key. Set `LLM_FALLBACK_PROVIDER` when using a non-OpenAI-compatible fallback.

The wizard can record an optional `CLOUD_WORKER_URL` for your own integration. This release does not dispatch jobs to that URL. To use a cloud node, install and run a separate copy on your VPS, configure its own workspace and provider, and secure access through a private tunnel. The local server has no built-in authentication; do not expose it directly to the internet.

## Configuration

Everything is set in `.env` (see [.env.example](.env.example) for every variable). Nothing points at a private server, and every integration is optional.

| What you want to plug in | Variables | Notes |
| --- | --- | --- |
| A hosted model API | `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_BASE_URL`, `LLM_THINK_MODEL` | `openai-compatible`, `anthropic`, `gemini` or `ollama`. Any OpenAI-compatible endpoint works through `LLM_BASE_URL`. |
| A local coding CLI agent | `LLM_PROVIDER=cli`, `CLI_AGENT`, `WORKSPACE_DIR`, `LLM_FALLBACK_PROVIDER` | Claude, Codex, Gemini or Antigravity CLI, signed in separately. |
| Several providers with failover | `PROVIDER_ORDER` plus `<NAME>_API_KEY` and `<NAME>_MODEL` | Tried in order. See Provider failover below. |
| Your own worker machines | `NODES_CONFIG`, `CLOUD_NODE_TOKEN`, `WORKER_TOKEN`, `WORKER_HOST`, `WORKER_PORT`, `WORKER_CONCURRENCY` | Run `npm run worker` on each machine. |
| Storage | `WORKSPACE_FILE`, `LOCAL_HUB_DIR` | Plain JSON on disk by default under `data/`. Swap `createWorkspaceStore` for any object with `read()` and `write(state)` to use a database. |
| Search sources | `DRIVE_SEARCH_URL`, `DRIVE_SEARCH_TOKEN`, `NOTION_TOKEN`, `NOTION_DATA_SOURCE_ID`, `SEARCH_CACHE_MS` | The `drive` scope calls any JSON endpoint you host. Pass extra sources to `createWorkspace({ providers })`. |
| Project defaults | `DEFAULT_PILLARS`, `DEFAULT_AUTONOMY` | Autonomy stays `manual` unless you change it. |
| Other surfaces sharing threads | `HUB_CONTEXT_TOKEN`, `HUB_URL` | Bearer token for trusted adapters. |
| Reverse proxy | `HOST`, `PORT`, `TRUST_PROXY`, `ALLOWED_HOSTS` | Keep `HOST=127.0.0.1` and put your own authenticated proxy in front. |

### Plug in your own agent

A background agent asks the hub before it acts, so opted-out projects stay untouched:

```bash
curl -s http://127.0.0.1:4173/api/agents/autonomous-projects
curl -s -X POST http://127.0.0.1:4173/api/projects/<id>/agent-run \
  -H 'content-type: application/json' \
  -d '{"prompt":"Draft next week plan","trigger":"background","pillar":"build"}'
```

A `409` means the project is manual or that function is off. Runs started by a person (`"trigger":"user"`) are always allowed.

## Projects, Notes and dashboards API

| Method and path | What it does |
| --- | --- |
| `GET /api/workspace` and `GET /api/workspace/config` | Full workspace and the allowed shelves, functions and search scopes |
| `POST /api/workspace/create` | The universal **+**: `{ "type": "project" \| "note" \| "task", ... }` |
| `POST /api/projects/:id/enable-pillar` and `/disable-pillar` | `{ "pillar": "research" }`. Turning off the last one returns `409` |
| `PATCH /api/projects/:id/autonomy` | `{ "autonomy": "manual" \| "auto" }` |
| `GET /api/projects/:id/tasks` and `GET /api/notes/:shelf/tasks` | Tasks for exactly one scope |
| `GET /api/notes/:shelf` | Notes on one shelf |
| `GET /api/workspace/search?q=&scope=` | Focus-only search across `all`, `projects`, `notes`, `drive` or `notion` |
| `PUT /api/projects/:id/dashboard` and `GET ...?stage=` | Save a validated `dashboard.json`, read the widgets for a stage |
| `POST /api/projects/:id/agent-run` | Queue agent work scoped to the project, gated by autonomy and functions |

The same rules are exported as plain modules you can reuse in any app: `src/workspace-model.js`, `src/dashboard-primitives.js`, `src/swr-cache.js` and `src/wake-refresh.js`.

## Track work from another terminal

Keep the hub running on the same machine. These three lines can be adapted to a shell hook or used directly:

```bash
id=$(node bin/hub-track.js start "Review the project")
node bin/hub-track.js progress "$id" "Reading the code"
node bin/hub-track.js done "$id"
```

The ID is printed by `start`. Progress appears on the running card and `done` moves it to completed. Tracking uses the local server, so it remains consistent with the hub's in-memory state. Set `HUB_URL` for a different loopback port. If the hub is stopped, tracking fails and can be retried after restart. A shell hook should call `done` only when the work succeeds.

Your `.env` file and local `data/` folder stay on your machine and are ignored by Git.

## Continue a task on another surface

Start a task in Telegram, add a detail by voice, and ask Codex, Claude or Antigravity to pick it up. Each connected surface sends user messages, assistant replies and progress to the same hub. The hub keeps the first request, the conversation and a title for each surface under one `contextId`.

The CLI and HTTP API are included. Connect your Telegram bot, voice bridge, web app or coding harness through its own trusted adapter. The web dashboard continues to manage jobs and approvals. The context API gives web apps a way to share task threads. Health, email and public conversations stay out of shared threads.

Try a sample handoff while `npm run demo` is running:

```bash
node bin/hub-track.js context-preview codex "Continue the studio move checklist from my earlier call"
# Use the contextId printed by the preview.
node bin/hub-track.js context-handoff codex "<context-id>" "Check who owns each step"
```

Record a new task and add a turn from another surface:

```bash
context_id=$(node bin/hub-track.js context-turn telegram user "Plan the workshop recap" - "Workshop recap")
node bin/hub-track.js context-turn voice user "Use a one-page format" "$context_id"
node bin/hub-track.js context-handoff claude "$context_id" "Draft the first version"
```

With a saved ID, an adapter can ask for a brief directly. Without one, `previewImplicitHandoff` looks for a recent thread that matches a follow-up. A clear candidate supplies an ID. If the result is uncertain, ask for a specific task or an explicit ID. Preview never modifies a thread or starts a job. Pass the brief and current request to the selected agent, then record its reply under the same ID.

### Connect an adapter

Send JSON to these endpoints on your hub:

| Method and path | Request fields | Result |
|---|---|---|
| `POST /api/context/turns` | `channel`, `role`, `text`, optional `title` and `contextId` | Context ID and turn count. Omit the ID on the first user turn. |
| `POST /api/context/read` | `channel`, `contextId` | Original goal, per-channel titles and all turns. |
| `POST /api/context/preview` | `channel`, `text` | `clear-candidate` with an ID, `uncertain`, `no-match`, or `null` for text without a continuation cue. |
| `POST /api/context/handoff` | `channel`, `contextId`, optional `instruction` | Text brief with the goal, titles, recent turns and current request. |
| `GET /api/events/stream` | Optional `Last-Event-ID` header or `?since=<id>` | Real-time SSE stream from the bounded `liveEventRing` with replay and heartbeats (alias `GET /api/live-events`). |
| `GET /api/fast-read` | Optional `?q=<query>` | Zero-token instant local summary or matched query answer without invoking any LLM (also `POST /api/fast-read`). |
| `GET /api/providers/policy` | None | Current 3-state provider policy (`Active`, `Reserve`, `Off`), quota remaining, and soonest reset. |
| `PATCH /api/providers/policy/:id` | `state` (`active`, `reserve`, `off`), optional `quotaRemaining`, `resetAt` | Updates a provider state and emits a `provider.policy_changed` live event. |
| `POST /api/ask` | `prompt`, optional `thread`, `scopeKey`, `scopeTitle`, `allowFastRead` | Queues a scoped or general chat turn, or returns an instant zero-token answer when `allowFastRead: true` matches. |

Use `telegram`, `voice`, `web-app`, `codex`, `claude`, `antigravity`, `gemini` or `cli` as the channel. The turn roles are `user`, `assistant` and `execution`. Use `execution` for progress and outcomes. Only trusted adapters should choose these channels. Authenticate the user and check the conversation's privacy before making a request. Keep saved turns as reference when passing a brief to an agent.

Run one hub process per `data/context/` directory. Each update writes the goal, titles and turns together. Demo threads live in memory. The hub redacts common credential patterns before saving text, including private keys, API keys, bearer tokens, OTPs, passwords and query secrets. Keep credentials out of adapter logs and prompts too.

The context API defaults to loopback. For a trusted remote adapter or reverse proxy, set `HUB_CONTEXT_TOKEN` to a strong random value and send it as a bearer token over HTTPS through your private proxy. Keep it on the adapter's backend. The token protects only the context endpoints. The hub is intended for a single user, with access controlled by the local machine or the trusted adapter.

## Testing

```bash
npm test
```


## Interactive prototype & visual flow

Try the live browser prototype (zero setup, runs in your browser): [hub.mohammed-km.in](https://hub.mohammed-km.in)

```mermaid
flowchart LR
  T[Telegram] <-->|Messages and replies| H[Universal Task Context Hub]
  V[Private voice] <-->|Messages and replies| H
  W[Connected web apps] <-->|Messages and replies| H
  A[Codex, Claude, Antigravity and other CLI agents] <-->|Handoff briefs and progress| H
  H --> S[Redacted goal, turns and titles by context ID]
  P[Health, email and public channels] --> I[Keep separate]
  D[Memory Hub dashboard] --> C{Needs a decision?}
  C -->|Yes| G[Inline approval]
  C -->|No| E[Local CLI or LLM runner]
  G --> E
  E --> F[Completed feed]
```

## Interconnections

`memory-hub` runs completely standalone on your machine, and connects cleanly with six sibling open-source tools when you want a unified multi-app desk:

| Connected tool | Live showcase | How it connects to `memory-hub` |
|---|---|---|
| **Agent Council** (`agent-council`) | [council.mohammed-km.in](https://council.mohammed-km.in) | Powers the docked Personal Council panel, 6 stateful Master Agents, explicit citizen pills, Group Info Reflect/persona tuning, and Tier-1/Tier-2 project memory overlays. |
| **Input Engine** (`input-engine`) | [input.mohammed-km.in](https://input.mohammed-km.in) | Shares the composer, draft persistence, scoped chats (`scopeKey`), and fast-read status queries. |
| **Research Desk** (`research-desk`) | [desk.mohammed-km.in](https://desk.mohammed-km.in) | Shares `LOCAL_HUB_DIR` quick-task handoffs and the Idea Recommendation Engine across research and tasks. |
| **Build Pipeline** (`build-pipeline`) | [builder.mohammed-km.in](https://builder.mohammed-km.in) | Routes build tasks via `LOCAL_HUB_DIR` and surfaces build approvals and job progress in the Hub SSE stream. |
| **People Network** (`people-network`) | [people.mohammed-km.in](https://people.mohammed-km.in) | Sends follow-ups and outward-communication approvals into Waiting hard-blocker cards. |
| **Discord Agent** (`discord-agent`) | [discord.mohammed-km.in](https://discord.mohammed-km.in) | Bridges channel messages and approvals into `/api/context/*` and `/api/approvals` while subscribing to `/api/events/stream`. |
| **Agent Engine** (`agent-engine`) | [engine.mohammed-km.in](https://engine.mohammed-km.in) | Executes queued jobs using the 3-state `Active` / `Reserve` / `Off` provider policy and reports failures with auto-diagnosed hints. |

To connect sibling apps on the same machine, point each app's `LOCAL_HUB_DIR` to one shared local directory and point external adapters (Discord, CLI hooks, or worker nodes) at `HUB_URL` with `HUB_CONTEXT_TOKEN` for `/api/context/*`.

## How it connects to the Digital Brain

In my personal setup, Memory Hub is the daily control surface over my [Digital Brain](https://brain.mohammed-km.in), tracking tasks, approvals, Personal Council threads, PC Backup (`chat.sqlite3` + Discord + 30s watchdog), and background runs started from any coding agent. Use it standalone on your PC with `hub-track`, or connect it to a Digital Brain folder to keep multi-agent work visible in one calm page.


## Part of the Digital Brain Architecture

[Digital Brain Architecture](https://brain.mohammed-km.in/) maps both workflows.

[Memory Hub](https://hub.mohammed-km.in/), [Research Desk](https://desk.mohammed-km.in/) and [Build Pipeline](https://builder.mohammed-km.in/) share a cross-app Hub and quick-task routing. One Idea Recommendation Engine suggests tasks, projects, research and builds, while [Agent Council](https://council.mohammed-km.in/) powers the docked Personal Council and stateful specialist agents.

In the connected system, one tap on the Three-Bar Pulse button in [Input Engine](https://input.mohammed-km.in/) morphs in-place into the [Live Voice Assistant](https://talk.mohammed-km.in/) liquid-silver WebRTC orb with active app context preloaded, while [Call Agent](https://call.mohammed-km.in/) handles three-lane PSTN phone calls with unified call + WhatsApp contact memory.

Each open-source edition runs independently.

See the full system map. [Digital Brain Architecture](https://brain.mohammed-km.in)

Think of the Digital Brain Architecture as the **DNA of your information**: a portable Markdown folder of memory, rules, and project state that can be cloned across multiple machines (a dual-computing setup with your local PC and an optional cloud server) and orchestrated by your coding agents (Claude Code, Codex, Gemini, Antigravity).

From a software standpoint, each repository below is intentionally shipped as an **independent, standalone tool** so you can install just one piece on your PC in two minutes with zero cloud required. Their value multiplies when you connect them around a shared Digital Brain folder and optional cloud node:

| Component | What it does in the system | Interactive Prototype | Open-Source Repo |
|---|---|---|---|
| **Digital Brain Architecture** | Core portable Markdown memory, routing, and dual-platform architecture | [brain.mohammed-km.in](https://brain.mohammed-km.in) | System architecture |
| **Agent Council** | Personal Council Stage 2, 6 stateful Master Agents, Tier-1/Tier-2 overlays, Level 1–4 Adaptive Swarm Ladder | [council.mohammed-km.in](https://council.mohammed-km.in) | [mohd-km/agent-council](https://github.com/mohd-km/agent-council) |
| **Multi-Node Agent Engine** | Routes work across local CLIs, API failover, and PC + cloud compute nodes | [engine.mohammed-km.in](https://engine.mohammed-km.in) | [mohd-km/agent-engine](https://github.com/mohd-km/agent-engine) |
| **Agent Intent Router** | Classifies requests and selects a routing path | [router.mohammed-km.in](https://router.mohammed-km.in) | [mohd-km/agent-intent-router](https://github.com/mohd-km/agent-intent-router) |
| **Personal Agent Memory Hub** **(this repo)** | Daily hub for tasks, approvals and conversations that continue across agents | [hub.mohammed-km.in](https://hub.mohammed-km.in) | [mohd-km/memory-hub](https://github.com/mohd-km/memory-hub) |
| **Deep Research Report Desk** | Report-first research workspace with inline SVG charts to ingest new ideas into your brain | [desk.mohammed-km.in](https://desk.mohammed-km.in) | [mohd-km/research-desk](https://github.com/mohd-km/research-desk) |
| **Software Build Pipeline** | Staged Idea -> Spec -> Approve -> Build -> Verify cockpit for software projects | [builder.mohammed-km.in](https://builder.mohammed-km.in) | [mohd-km/build-pipeline](https://github.com/mohd-km/build-pipeline) |
| **Personal Network and People Graph** | Human-first personal CRM for circles, warm intro paths, meeting prep, and opportunities | [people.mohammed-km.in](https://people.mohammed-km.in) | [mohd-km/people-network](https://github.com/mohd-km/people-network) |
| **Telegram Agent Control Desk** | Mobile chat front door with allowlist auth, inline Approve/Decline buttons, and briefings | [telegram.mohammed-km.in](https://telegram.mohammed-km.in) | [mohd-km/telegram-agent](https://github.com/mohd-km/telegram-agent) |
| **Call Agent (Voice Agent Bridge)** | Three-lane PSTN phone assistant with owner, guest, and outbound lanes plus unified call + WhatsApp contact memory | [call.mohammed-km.in](https://call.mohammed-km.in) | [mohd-km/voice-agent-bridge](https://github.com/mohd-km/voice-agent-bridge) |
| **Live Voice Assistant** | Direct browser-to-ElevenLabs WebRTC orb with standing token pool prefetch, hardware AEC barge-in, and warm workers | [talk.mohammed-km.in](https://talk.mohammed-km.in) | [mohd-km/live-voice-assistant](https://github.com/mohd-km/live-voice-assistant) |

### Provider failover

Set `PROVIDER_ORDER=claude,codex,gemini,openai,ollama` in `.env` to try providers in order. Claude and Codex use their installed CLIs. Gemini uses its API when `GEMINI_API_KEY` is set and its CLI otherwise. For API providers set the matching `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` or `GEMINI_API_KEY` and `OPENAI_MODEL`, `ANTHROPIC_MODEL` or `GEMINI_MODEL`. Ollama needs `OLLAMA_MODEL`. Optional provider-specific `_BASE_URL` and `_THINK_MODEL` values override defaults. A failed provider cools down briefly; HTTP 429 uses Retry-After when supplied. If the order is empty, the original single-provider settings continue to work.

### Remote workers

Copy `nodes.example.json` to a private file and set `NODES_CONFIG` to its path. Put each node's URL and token environment variable name in the file, and set that token in the hub's `.env`. On the worker machine, configure the same value as `WORKER_TOKEN`, configure its providers, then run `npm run worker`. `WORKER_HOST`, `WORKER_PORT` and `WORKER_CONCURRENCY` control its listener and capacity. The hub checks free memory and slots before dispatching. If no node is available it runs locally. An uncertain dispatch is reported as a failure so a job is not silently run twice. Use an authenticated HTTPS reverse proxy or a trusted private network; the worker defaults to loopback and its bearer token must remain secret.

## Local Hub, Ideas and callbacks

Open **Local Hub** to add and track short tasks. The destination app can move a
task between Waiting, Queued, Running and Failed, or mark it Done, or open its title in
that app's draft form. Opening a draft leaves submission to you. Choose a
destination explicitly or let Auto route by the task's verbs. Mixed or
unmatched tasks go to Memory when sharing is enabled.

The app keeps its own board by default. To share the board between compatible
local apps, create a directory for your user and point each app's
`LOCAL_HUB_DIR` at the same absolute path. Only task titles, routing fields,
statuses and callback request records are shared. Existing app workflows keep
their own storage and can run independently.

The **Ideas** lightbulb opens a batch of up to five suggestions. Select one to
fill the input, dismiss it to replenish the tray, or ask for five more. The local feed uses a finite catalog and
remembers issued suggestions across restarts and filters similar suggestions against the app’s current work. Split lines with Shift+Enter.
On a desktop keyboard, Enter submits. Ctrl+Enter or Command+Enter also submits.
Draft text stays in the browser tab until submission.

On a POSIX host, setting `LOCAL_HUB_DIR` exposes **Call me**. A click stores an
explicit request for the local callback worker. Its app context contains only
the app name, surface and optional record ID. The worker's separate adapter
handles the user's designated destination. Repeat clicks for the same context
return its existing status across restarts. Keep the callback records intact
and use a local filesystem that supports hard links and directory fsync. In
demo mode, this button only records a simulated request.

## Documents and Projects

Use **Documents** to write, read and edit Markdown in a full-page view.
The resolver checks ID, exact title, then slug, and asks you to choose by ID
if several records match. After a successful online visit, the same browser
can reopen cached records offline. **Ask** finds matching passages in the
current record using local search. **Modify** keeps an unsaved browser draft
and checks its revision when you explicitly save to the running app.
If a record changes elsewhere, copy your draft before discarding it to reload
the current revision.

**Projects** stores local project notes. To also read project titles from
Notion, set `NOTION_TOKEN` and `NOTION_DATA_SOURCE_ID` in your local server
configuration. Share the data source with the integration. The token stays
on the server. Open Projects to refresh the read-only snapshot. **Sync Notion projects** refreshes it on demand, and the saved list remains available offline.

Task, approval and job category labels come from local records. When submitting tasks through the API or tracker, use the category that fits your workflow. Existing categories remain usable in the filters.

### Local Engine controls

The Engine panel reads local provider policy. Cost and share edits last for the current server process. Demo mode adds sample agents and nodes. Starting the sample server changes its displayed status only. Integrations can supply their own `engineControls` adapters to `createHubServer` for tier lookup, startup, sign-in polling and refresh. The usage endpoints accept direct loopback requests only.

## License

MIT
