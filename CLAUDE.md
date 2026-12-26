# Tokenwise: notes for future work

- **Use Python 3.12.** `agents/composer.py` has a backslash inside an f-string expression, a syntax error on 3.11, although `pyproject.toml` allows 3.11. Set up with `uv sync --python 3.12`; CI does the same.
- **A broken Claude route can look healthy.** A failed provider call falls back to the other provider at the same tier, so runs still complete. Check `attempts_json` in the history database for Claude attempts with an `error`, not just the run status.
- **Model settings override the defaults in `config.py`.** `TOKENWISE_*_MODEL_ID` in `.env` or the host wins. Prices stay tied to the tier, so changing only the ID gives wrong costs.
- **Never send `temperature`.** The current models of both providers reject it with a 400.
- **Thinking counts toward the output limit** and is on by default for both providers. `LLMResponse.cut_short` marks truncated or refused replies; worker subtasks skip the validator and the same-model retry for these. At Tier 3 such a reply goes to the other provider once, then the piece fails. The planner, validator and composer do not check it; they get `THINKING_ROOM` extra tokens (`runner.py`) instead.
- **In `_execute_subtask`, the attempt is recorded before validation.** Anything that raises later reaches the `except` block with the attempt already in the list, so do not append it blindly.
- **Order of checks after a reply:** latency cutoff, budget lock, cut-short, validator. A slow cut-off reply therefore switches provider, and a budget-locked one is accepted as degraded.
- **A local `.env` can pin retired models.** It silently wins over new defaults in `config.py`. The eval refuses to run until such overrides are removed.
- **OpenAI models:** `gpt-6-luna` (Tier 1 and the validator), `gpt-6.2-sol` (Tier 2, planner, composer), `gpt-6.3-astra` (Tier 3). All three answered on the live API on 2026-12-26, including JSON mode on the first two. `o1` is dead (a live call returned 404), and `gpt-4o` and `gpt-4o-mini` stop on 2027-01-14.
- **Verify:** `uv run pytest`. All model calls are mocked, so the suite cannot show that a model ID or request parameter works on the live API.

## Frontend (`frontend/`)

- **Design rules are in `DESIGN.md`**, product facts in `PRODUCT.md`. It is a proof of concept with no hosted copy; do not add links to one.
- **Version every shipped change.** `frontend/package.json` holds the number, `pyproject.toml` must match (then run `uv lock`), and `src/changelog.json` needs an entry. `npm run check:version -- <base commit>` enforces it in CI. Docs and test files do not need a bump.
- **States live in one place.** `lib/run.ts` has `RUN_EDGES` and `PIECE_EDGES`; `lib/useRun.ts` has `LINK_EDGES`. A new backend event or status must go through them. Terminal states accept nothing.
- **The socket replays the whole backlog on every connect.** `useRun` skips events it has already seen; without that, a reconnect draws every stop twice.
- **A cancelled run is saved as `failed`** with the error "Run cancelled by user". The site shows it as stopped by reading that text, so do not reword it in the backend alone. `whyFailed` in `lib/format.ts` also reads the backend's "Subtask X failed" wording.
- **Map layout (`lib/layout.ts`):** a piece keeps its lane until its last dependent starts, and lines change height only just before the next stop. Break either and lines run through other stops. `layout.test.ts` covers both.
- **Route changes focus `#main`, not the heading.** Pages swap their heading when data arrives, which silently drops focus.
- **Costs are worker calls only.** Keep that label wherever a cost appears.
- **`/runs/:id` is a page, a socket and a DELETE.** The dev proxy sends page loads to `index.html` and the rest to port 8000; `PageFiles` in `main.py` does the same for the built site.
- **API tests need `frontend/dist`.** Run `npm run build` first.
- **Verify without paying:** build a `TokenwiseCoordinator` with fake `runner`, `orchestrator`, `validator` and `composer`, pass it to `create_app(..., validate_provider_keys=False)` with a temporary database, and drive that in a browser. Never submit a task on a server that has real keys.

## Quality eval (`evals/`)

- **Run:** `uv run python evals/run_eval.py smoke`, then `run --tasks pilot`, `run --tasks all --reps 2`, `label`, `judge`, `report`. `smoke`, `run` and `judge` cost money and only print an estimate without `--confirm-spend`. Get approval first. Never run them in CI.
- **`--limit` covers a whole results folder** (`--out`), including earlier runs, and needs raising for the full comparison (default $4). The app's own budget cap does not count every call.
- **Cost is counted at the HTTP layer**, by swapping the `httpx` name inside `execution/runner.py`. `LLMRunner.generate` hides an empty first reply, and the app's reported cost covers worker attempts only. If the runner stops using `httpx.AsyncClient.post`, `tests/test_eval.py` fails.
- **`SpendLimitReached` is a `BaseException` on purpose.** As an `Exception`, the app would catch it and fall back to the other provider.
- **Roles are recognised by the first words of each system prompt** (`ROLE_PREFIXES`). Change one and calls show up as `unknown`.
- **Code tasks need Docker running** with `python:3.12-slim`; otherwise they stay ungraded, not failed.
- **Tasks and graders:** each task in `evals/tasks.json` has a reference answer that must pass, and tests feed in deliberate mistakes that must fail.
- **Results are tied to a hash of the backend code.** After an app change, use a new `--out` name.
- **First full result (2026-12-26, 24 tasks run twice, `o1` already dead):** passes 37/48 for Tokenwise, 45/48 for one Opus 5.6 call, 47/48 for one Sonnet 5.6 call. Cost per run $0.047, $0.011 and $0.006. Two identical Tokenwise passes differed by 12 points, so ignore gaps under about 14.
- **The validator can fail a run over a correct piece.** It never sees the original task or the other pieces, so it rejected a correct merged config three times in a row (`json-config`). For the same reason, the final check misses broken word limits.
- **Hidden code tests run in a copy of the answer's namespace.** Sharing it let the tests' own imports overwrite names the answer used, which failed correct code.
