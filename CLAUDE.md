# Tokenwise: notes for future work

- **Use Python 3.12.** Set up with `uv sync --python 3.12`; CI does the same.
- **A broken Claude route can look healthy.** A failed provider call falls back to the other provider at the same tier, so runs still complete. Check `attempts_json` in the history database for Claude attempts with an `error`, not just the run status.
- **Model settings override the defaults in `config.py`.** `TOKENWISE_*_MODEL_ID` in `.env` or the host wins. Prices stay tied to the tier, so changing only the ID gives wrong costs.
- **Never send `temperature`.** The current models of both providers reject it with a 400.
- **One call first (3.1.0).** The task goes to Claude as written, with the same prompt and 16,000-token limit as the eval's direct calls (a test pins both). Splitting every task into 3 to 7 checked pieces was tried and measured: worse, slower and about 8 times the cost of one Sonnet call. Do not bring back a model validator without an eval; it rejected correct work and missed real errors.
- **Splitting is only for a whole answer cut off at the limit.** Sections run in order, each seeing the ones before it, and are joined with a blank line. That line can break formats such as CSV.
- **Thinking counts toward the output limit** and is on by default for both providers. `LLMResponse.problem` says why a reply is unusable; `cut_off` marks only the length limit, which is the one case that splits.
- **`LLMRunner.generate` sends exactly one request.** It used to resend empty replies silently, which hid their cost. Retries belong in `_run_piece`, where every attempt is recorded.
- **A local `.env` can pin retired models.** It silently wins over new defaults in `config.py`. The eval refuses to run until such overrides are removed.
- **OpenAI models:** `gpt-6-luna`, `gpt-6.2-sol` and `gpt-6.3-astra` (Tiers 1 to 3), used only as backups. All three answered one small prompt each on the live API on 2026-12-26; long replies are untested. `o1` is dead (a live call returned 404), and `gpt-4o` and `gpt-4o-mini` stop on 2027-01-14.
- **Verify:** `uv run pytest`. All model calls are mocked, so the suite cannot show that a model ID or request parameter works on the live API.

## Frontend (`frontend/`)

- **Design rules are in `DESIGN.md`**, product facts in `PRODUCT.md`. It is a proof of concept with no hosted copy; do not add links to one.
- **Version every shipped change.** `frontend/package.json` holds the number, `pyproject.toml` must match (then run `uv lock`), and `src/changelog.json` needs an entry. `npm run check:version -- <base commit>` enforces it in CI. Docs and test files do not need a bump.
- **States live in one place.** `lib/run.ts` has `RUN_EDGES` and `PIECE_EDGES`; `lib/useRun.ts` has `LINK_EDGES`; the backend's piece states are `PIECE_EDGES` in `schemas.py`, written only through `SubTaskResult.settle`. A new event or status must go through them. Terminal states accept nothing.
- **The socket replays the whole backlog on every connect.** `useRun` skips events it has already seen; without that, a reconnect draws every stop twice.
- **A cancelled run is saved as `failed`** with the error "Run cancelled by user". The site shows it as stopped by reading that text, so do not reword it in the backend alone. `whyFailed` and `plainReason` in `lib/format.ts` also read "Subtask X failed", "The answer was too long", "timed out after" and `stop_reason=`.
- **Map layout (`lib/layout.ts`):** a piece keeps its lane until its last dependent starts, and lines change height only just before the next stop. Break either and lines run through other stops. `layout.test.ts` covers both.
- **Route changes focus `#main`, not the heading.** Pages swap their heading when data arrives, which silently drops focus.
- **Old runs have partial costs.** Runs saved before 3.1.0 have no `counts_every_call` and left out planning, checking and combining. Mark them wherever a cost appears, and keep them out of the home page's cost range.
- **`/runs/:id` is a page, a socket and a DELETE.** The dev proxy sends page loads to `index.html` and the rest to port 8000; `PageFiles` in `main.py` does the same for the built site.
- **API tests need `frontend/dist`.** Run `npm run build` first.
- **Verify without paying:** build a `TokenwiseCoordinator` with a fake `runner`, pass it to `create_app(..., validate_provider_keys=False)` with a temporary database, and drive that in a browser. A reply with `stop_reason="max_tokens"` followed by `{"sections": [...]}` makes it split. Never submit a task on a server that has real keys.

## Quality eval (`evals/`)

- **Run:** `uv run python evals/run_eval.py smoke`, then `run --tasks pilot`, `run --tasks all --reps 2`, `label`, `judge`, `report`. `smoke`, `run` and `judge` cost money and only print an estimate without `--confirm-spend`. Get approval first. Never run them in CI.
- **`--limit` covers a whole results folder** (`--out`), including earlier runs, and needs raising for the full comparison (default $4). The app's own budget cap does not count every call.
- **Cost is counted at the HTTP layer**, by swapping the `httpx` name inside `execution/runner.py`, so the app's own figure can be checked against it. If the runner stops using `httpx.AsyncClient.post`, `tests/test_eval.py` fails.
- **`SpendLimitReached` is a `BaseException` on purpose.** As an `Exception`, the app would catch it and fall back to the other provider.
- **Roles are recognised by the first words of the planner and section prompts** (`ROLE_PREFIXES`). Change one and its calls are counted as `single call`.
- **`--tasks all` is the 24 standard tasks.** `--tasks long` is two tasks too long for one reply, which exist to make Tokenwise split. Run them for Tokenwise only: a direct call stops at the same limit and fails by design.
- **Code tasks need Docker running** with `python:3.12-slim`; otherwise they stay ungraded, not failed.
- **Tasks and graders:** each task in `evals/tasks.json` has a reference answer that must pass, and tests feed in deliberate mistakes that must fail.
- **Results are tied to a hash of the backend code.** After an app change, use a new `--out` name.
- **Result that led to 3.1.0 (2026-12-26, 24 tasks run twice, `o1` already dead):** passes 37/48 for the old splitting design, 45/48 for one Opus 5.6 call, 47/48 for one Sonnet 5.6 call. Cost per run $0.047, $0.011 and $0.006. Two identical passes of the old design differed by 12 points, so ignore gaps under about 14.
- **3.1.0 result (2026-12-26, same tasks, run twice):** passes 46/48 for Tokenwise, 47/48 for one Sonnet 5.6 call, 45/48 for one Haiku 5.5 call. Cost per run $0.0063, $0.0063 and $0.0006. The three pass rates are within noise, so Haiku as the default is worth a larger test. No call failed, so switching models is proven only with fake replies.
- **Long tasks (once each):** both split, passed, and joined cleanly at 17,500 to 18,600 words. About $0.73 and 6 minutes each; the cut-off first reply is $0.16 of that.
- **Hidden code tests run in a copy of the answer's namespace.** Sharing it let the tests' own imports overwrite names the answer used, which failed correct code.
