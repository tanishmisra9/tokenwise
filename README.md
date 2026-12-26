# Tokenwise

![License: MIT](https://img.shields.io/badge/license-MIT-blue) ![Python](https://img.shields.io/badge/python-3.12-3776AB?logo=python&logoColor=white) ![React](https://img.shields.io/badge/React-20232A?logo=react&logoColor=61DAFB) [![CI](https://github.com/tanishmisra9/tokenwise/actions/workflows/ci.yml/badge.svg)](https://github.com/tanishmisra9/tokenwise/actions/workflows/ci.yml)

Tokenwise is a full-stack orchestration app that turns one complex prompt into a dependency-aware execution plan, routes each subtask to a cost-conscious model tier, validates outputs, escalates when necessary, composes a final answer, and keeps a persistent cost/savings history.

> **Note:** Tokenwise was previously deployed on Railway (see `railway.toml`, `Dockerfile`, `start.sh`). That deployment was taken down in November 2026; run it locally using the instructions below.

The current product includes:

- A FastAPI backend with live WebSocket streaming
- A React + Vite frontend that draws each run as a route map
- OpenAI + Anthropic model routing
- SQLite-backed run history and savings analytics
- Rate limiting, run cancellation, and daily spend guards
- A comprehensive mocked test suite

## How Tokenwise works

At a high level, a run goes through these stages:

1. The orchestrator breaks a user task into 3 to 7 subtasks.
2. Each subtask gets an initial route based on complexity, quality floor, routing hint, and session-level escalation memory.
3. Dependency-free subtasks can run in parallel; dependent subtasks wait until prerequisites complete.
4. Each subtask is executed, validated, retried on transient issues, and escalated by provider or tier when needed.
5. When all subtasks finish, the composer produces a final answer.
6. The composed answer is validated once, optionally revised once, and then returned.
7. Run economics and historical savings are written to SQLite and surfaced to the frontend.

## Current frontend

The frontend is a React 19, TypeScript and Tailwind 4 app built with Vite. A run is drawn as a route map: each piece is a line that climbs a tier only when a model falls short.

- **How it works (`/`)**: a playable sample with made-up figures, then the task box
- **Run (`/runs/:id`)**: the live or saved map, the reason for each move, the answer, and the same facts as a plain list
- **Ledger (`/ledger`)**: every past run and what its worker calls cost
- **Changelog (`/changelog`)**: what changed in each version

It has light and dark colours, works by keyboard, and turns the map top to bottom on phones. The look is described in [DESIGN.md](DESIGN.md).

Costs shown are for worker calls only. Planning, checking and combining also cost money but are not recorded.

## Repository structure

```text
tokenwise/
├── frontend/                     # React + Vite UI
├── tests/                        # Pytest suite
├── evals/                        # Quality eval (makes paid calls when confirmed)
├── tokenwise/backend/agents/     # Orchestrator, validator, composer
├── tokenwise/backend/execution/  # OpenAI / Anthropic runner adapters
├── tokenwise/backend/router/     # Tier routing and escalation logic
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

### Timeout settings

- `TOKENWISE_TIER1_TIMEOUT` default `15`
- `TOKENWISE_TIER2_TIMEOUT` default `30`
- `TOKENWISE_TIER3_TIMEOUT` default `90`

### Max output token settings

- `TOKENWISE_TIER1_MAX_OUTPUT_TOKENS` default `1500`
- `TOKENWISE_TIER2_MAX_OUTPUT_TOKENS` default `3000`
- `TOKENWISE_TIER3_MAX_OUTPUT_TOKENS` default `6000`

### Model configuration

- `TOKENWISE_META_AGENT_PROVIDER` default `openai`
- `TOKENWISE_OPENAI_TIER1_MODEL_ID` default `gpt-6-luna`
- `TOKENWISE_OPENAI_TIER2_MODEL_ID` default `gpt-6.2-sol`
- `TOKENWISE_OPENAI_TIER3_MODEL_ID` default `gpt-6.3-astra`
- `TOKENWISE_ANTHROPIC_TIER1_MODEL_ID` default `claude-haiku-5-5`
- `TOKENWISE_ANTHROPIC_TIER2_MODEL_ID` default `claude-sonnet-5-6`
- `TOKENWISE_ANTHROPIC_TIER3_MODEL_ID` default `claude-opus-5-6`

## Routing model

Tokenwise routes work by both complexity and task type.

### Complexity -> starting tier

- `low` -> Tier 1
- `medium` -> Tier 2
- `high` -> Tier 3

### Quality floor

Quality floor can raise the minimum tier:

- `low` -> no floor
- `medium` -> minimum Tier 2
- `high` -> minimum Tier 3

### Routing hint -> provider affinity

- `structured_output` -> Anthropic
- `instruction_following` -> Anthropic
- `creative_synthesis` -> Anthropic
- `code_generation` -> OpenAI
- `general_reasoning` -> OpenAI

### Escalation memory

The router also keeps in-memory failure counts for `(routing_hint, tier)` pairs during the current process lifetime. After repeated failures, it can start a similar subtask one tier higher on future runs in the same session.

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

Returns cumulative totals, recent runs, and routing-hint savings breakdown. `?limit=` sets how many runs to list, from 1 to 500:

```json
{
  "total_runs": 12,
  "total_tokens": 48291,
  "total_spent_usd": 1.273,
  "total_saved_usd": 0.624,
  "avg_savings_pct": 37.42,
  "runs": [],
  "routing_hint_breakdown": {
    "general_reasoning": {
      "subtask_count": 18,
      "avg_savings_pct": 41.13
    }
  }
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
- `run_completed`
- `run_failed`

If a client connects to an unknown run ID, the socket is accepted and then closed with code `4404`.

## Runtime behavior and safeguards

### Parallel execution

Independent subtasks run in parallel batches. Subtasks with dependencies wait until prerequisite outputs are available.

### Validation

Subtask outputs are validated with a dedicated validator agent. Structured output uses special handling:

- `json` expects parseable JSON
- `list` accepts bullets, numbered lists, or plain line-separated items

### Retries and escalation

Tokenwise can:

- retry transient empty model responses once inside the runner
- retry the same model once after some validation failures
- switch providers
- escalate from Tier 1 -> 2 -> 3

### Budget lock

If a run exceeds its budget cap, remaining unstarted subtasks are forced to Tier 1 and marked as degraded completions rather than failing the run purely on quality.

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
- Savings are tracked against a Tier 3 baseline.
