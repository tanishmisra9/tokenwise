# Tokenwise

![License: MIT](https://img.shields.io/badge/license-MIT-blue) ![Python](https://img.shields.io/badge/python-3.12-3776AB?logo=python&logoColor=white) ![React](https://img.shields.io/badge/React-20232A?logo=react&logoColor=61DAFB) [![CI](https://github.com/tanishmisra9/tokenwise/actions/workflows/ci.yml/badge.svg)](https://github.com/tanishmisra9/tokenwise/actions/workflows/ci.yml)

Tokenwise is a full-stack orchestration app that answers a task with one model call, brings in another provider or a stronger model only when that call fails, writes very long answers in sections, and keeps a history of what every run did and cost.

> **Note:** Tokenwise was previously deployed on Railway (see `railway.toml`, `Dockerfile`, `start.sh`). That deployment was taken down in November 2026; run it locally using the instructions below.

The current product includes:

- A FastAPI backend with live WebSocket streaming
- A React + Vite frontend that draws each run as a route map
- OpenAI + Anthropic model routing
- SQLite-backed run history with the cost of every call
- Rate limiting, run cancellation, and daily spend guards
- A comprehensive mocked test suite

## How Tokenwise works

1. The whole task goes to one model as written. The quality setting picks it: `low` is Claude Haiku 5.5, `medium` (the default) is Claude Sonnet 5.6 and `high` is Claude Opus 5.6.
2. If the call fails, times out, is declined or comes back empty, the other provider tries at the same tier. After that the run moves up a tier.
3. If the answer is cut off at the output limit, a planner lists 2 to 6 sections. They are written in order, each seeing the ones before it, and joined.
4. The run, every attempt and the full cost are saved to SQLite and shown in the frontend.

Nothing checks whether a complete answer is right.

### Why one call

Until version 3.1 Tokenwise split every task into 3 to 7 subtasks, checked each one and combined them. In our eval of 24 tasks, each run twice, that passed 37 of 48 checks at $0.047 a run. One Claude Sonnet 5.6 call passed 47 of 48 at $0.006. Version 3.1 passes 46 of 48 at $0.006, which matches a direct call within the test's margin of error. Two tasks too long for one reply were also split and joined correctly, at about $0.73 each. The eval is in [evals/](evals/); it is small and home-made, so treat it as a guide for this project only.

## Current frontend

The frontend is a React 19, TypeScript and Tailwind 4 app built with Vite. A run is drawn as a route map: usually one stop, with more when another model takes over or a long answer is split.

- **How it works (`/`)**: a playable sample with made-up figures, then the task box
- **Run (`/runs/:id`)**: the live or saved map, the reason for each move, the answer, and the same facts as a plain list
- **Ledger (`/ledger`)**: every past run and what it cost
- **Changelog (`/changelog`)**: what changed in each version

It has light and dark colours, works by keyboard, and turns the map top to bottom on phones. The look is described in [DESIGN.md](DESIGN.md).

Costs count every call that got a reply. A call that timed out has no known cost, though the provider may charge for it. Runs saved before 3.1 left some calls out and are marked.

## Repository structure

```text
tokenwise/
├── frontend/                     # React + Vite UI
├── tests/                        # Pytest suite
├── evals/                        # Quality eval (makes paid calls when confirmed)
├── tokenwise/backend/agents/     # Planner for answers that need splitting
├── tokenwise/backend/execution/  # OpenAI / Anthropic runner adapters
├── tokenwise/backend/router/     # Which model goes first and which comes next
├── tokenwise/backend/tracker/    # Cost + history tracking
├── tokenwise/backend/main.py     # FastAPI app entrypoint
├── tokenwise/backend/runtime.py  # Coordinator + event hub
└── tokenwise/backend/models/     # Shared schemas
```

## Requirements

- Python 3.12
- Node.js 22.12+
- `uv`
- Valid `OPENAI_API_KEY`
- Valid `ANTHROPIC_API_KEY`

## Local setup

1. Copy the environment template:

```bash
cp .env.example .env
```

2. Add provider credentials to `.env`:

```bash
OPENAI_API_KEY=...
ANTHROPIC_API_KEY=...
```

3. Install backend dependencies:

```bash
uv sync --python 3.12
```

4. Install frontend dependencies:

```bash
cd frontend
npm install
cd ..
```

## Running locally

Start the backend:

```bash
uv run uvicorn tokenwise.backend.main:app --reload
```

Start the frontend in a second terminal:

```bash
cd frontend
npm run dev
```

Default local addresses:

- Backend: `http://127.0.0.1:8000`
- Frontend: `http://localhost:5173` (passes API calls on to port 8000)

To use one server instead, run `npm run build` in `frontend` before starting the backend, then open `http://127.0.0.1:8000`.

By default, run history is stored in `tokenwise.db` at the repo root.

## Environment variables

The most important settings are documented in [.env.example](.env.example).

### Core app settings

- `TOKENWISE_API_HOST` default `127.0.0.1`
- `TOKENWISE_API_PORT` default `8000`
- `TOKENWISE_DB_PATH` default `tokenwise.db`
- `TOKENWISE_DAILY_BUDGET_USD` default `10.0`
- `TOKENWISE_MAX_TASK_LENGTH` default `2000`
- `TOKENWISE_MAX_CONCURRENT_RUNS` default `3`

### Limits for each call

- `TOKENWISE_REQUEST_TIMEOUT` default `180` (seconds)
- `TOKENWISE_MAX_OUTPUT_TOKENS` default `16000`, thinking included. A longer answer is split into sections.

### Model configuration

- `TOKENWISE_OPENAI_TIER1_MODEL_ID` default `gpt-6-luna`
- `TOKENWISE_OPENAI_TIER2_MODEL_ID` default `gpt-6.2-sol`
- `TOKENWISE_OPENAI_TIER3_MODEL_ID` default `gpt-6.3-astra`
- `TOKENWISE_ANTHROPIC_TIER1_MODEL_ID` default `claude-haiku-5-5`
- `TOKENWISE_ANTHROPIC_TIER2_MODEL_ID` default `claude-sonnet-5-6`
- `TOKENWISE_ANTHROPIC_TIER3_MODEL_ID` default `claude-opus-5-6`

## Routing model

| Quality | First model | If it gives no usable answer |
| --- | --- | --- |
| `low` | Tier 1, Claude Haiku 5.5 | OpenAI at Tier 1, then Tiers 2 and 3 |
| `medium` | Tier 2, Claude Sonnet 5.6 | OpenAI at Tier 2, then Tier 3 |
| `high` | Tier 3, Claude Opus 5.6 | OpenAI at Tier 3 |

## API surface

### `GET /health`

Simple healthcheck:

```json
{ "status": "ok" }
```

### `POST /run`

Starts a run and returns a WebSocket path.

Example request:

```json
{
  "task": "Compare Spotify and Apple Music over the next 5 years.",
  "quality_floor": "medium"
}
```

`budget_cap_usd` is still supported by the backend contract, but it defaults to `999.0` and the current frontend does not send it.

Example response:

```json
{
  "run_id": "run_1234567890",
  "ws_path": "/runs/run_1234567890"
}
```

### `GET /history`

Returns totals and recent runs. `?limit=` sets how many runs to list, from 1 to 500:

```json
{
  "total_runs": 12,
  "total_tokens": 48291,
  "total_spent_usd": 1.273,
  "runs": []
}
```

### `GET /history/{run_id}`

Returns one saved run with its plan, every attempt and the answer. Returns `404` if the run ID is unknown.

### `DELETE /runs/{run_id}`

Requests cooperative cancellation of an in-flight run:

```json
{ "cancelled": true }
```

Returns `404` if the run ID is unknown.

### `WS /runs/{run_id}`

Streams live event envelopes:

```json
{
  "event": "subtask_started",
  "run_id": "run_123",
  "timestamp": "2026-04-13T21:52:00.000000+00:00",
  "payload": {}
}
```

Current event types:

- `run_started`
- `plan_ready`
- `subtask_started`
- `subtask_escalated`
- `subtask_completed`
- `task_split` (the answer was cut off; carries the sections that follow)
- `run_completed`
- `run_failed`

If a client connects to an unknown run ID, the socket is accepted and then closed with code `4404`.

## Runtime behavior and safeguards

### Order of attempts

Each piece tries the other provider at the same tier, then moves up a tier, and so on until Tier 3. A cut-off section is treated like a failed call; only the whole answer is ever split.

### Budget lock

If a run reaches its budget cap, the sections not yet started are written at Tier 1 and marked as degraded. The cap cannot stop a call that has already been sent.

### Cancellation

Cancellation is cooperative. Active provider calls are not force-killed mid-request; the coordinator stops at the next safe execution boundary and emits `run_failed` with `Run cancelled by user`.

### History retention

The event hub keeps closed run streams in memory for a short TTL and cleans them up in the background. Run history itself is persisted in SQLite.

## Rate limits and guards

The FastAPI app currently enforces:

- `POST /run`: `10/minute` per IP
- `GET /history`: `30/minute` per IP
- `GET /history/{run_id}`: `60/minute` per IP
- `DELETE /runs/{run_id}`: `20/minute` per IP

It also blocks new runs when:

- total spend started today in UTC reaches `TOKENWISE_DAILY_BUDGET_USD`
- concurrent in-flight runs reach `TOKENWISE_MAX_CONCURRENT_RUNS`
- task length exceeds `TOKENWISE_MAX_TASK_LENGTH`

## Testing

Run the backend test suite:

```bash
uv run pytest --tb=short
```

Some API tests open the built site, so build the frontend first. Run its tests and build with:

```bash
cd frontend
npm test
npm run build
```

The test suite uses mocked LLM calls. It does not make real OpenAI or Anthropic API requests.

## Versioning

The version lives in `frontend/package.json`, `pyproject.toml` matches it, and `frontend/src/changelog.json` records it. The site footer shows it. Any change to shipped code needs a new version and a changelog entry: major for a redesign, minor for a new feature, patch for a fix. CI runs `npm run check:version` and fails if they disagree.

## Notes

- The backend requires both provider keys by default at app startup unless you construct `create_app(..., validate_provider_keys=False)` for tests.
- History statistics include completed and failed runs.
- Runs saved before 3.1 still open. `counts_every_call` is `false` on them.
