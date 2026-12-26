from __future__ import annotations

import asyncio

import pytest

from tokenwise.backend.agents import planner
from tokenwise.backend.models.schemas import PIECE_EDGES, PieceStatus, QualityFloor, RunRequest
from tokenwise.backend.runtime import SINGLE_CALL_SYSTEM

PLAN = '{"sections": ["Part one", "Part two", "Part three"]}'
SONNET, SOL = "claude-sonnet-5-6", "gpt-6.2-sol"


@pytest.fixture
def reply(llm_response_factory):
    return llm_response_factory


@pytest.fixture
def cut(reply):
    return reply("half an ans", stop_reason="max_tokens")


@pytest.fixture
def play(coordinator_factory, mock_settings, mock_runner):
    """Runs a task against queued replies (an exception is raised). Returns the events and the saved run."""

    async def _play(*replies, task="Do it.", before=None, settings=None, **request):
        for item in replies:
            mock_runner._queue.append(item)
        coordinator = coordinator_factory(settings=settings or mock_settings(), runner=mock_runner)
        if before:
            before(coordinator)
        await coordinator.run("run_1", RunRequest(task=task, **request))
        assert not mock_runner._queue, "some replies were never asked for"
        return coordinator.event_hub.ensure_run("run_1").backlog, coordinator.history_store.get_run("run_1")

    return _play


def names(events):
    return [event.event.value for event in events]


def models(run):
    return [attempt.model_id for piece in run.subtask_results for attempt in piece.attempts]


def calls(mock_runner):
    return [call.kwargs for call in mock_runner.generate.await_args_list]


async def test_ordinary_task_is_one_call_with_the_task_as_written(play, reply, mock_runner):
    events, run = await play(reply("the answer"), task="Write a haiku.")

    [call] = calls(mock_runner)
    assert (call["model_id"], call["system_prompt"], call["user_prompt"]) == (SONNET, SINGLE_CALL_SYSTEM, "Write a haiku.")
    assert call["max_output_tokens"] == 16_000
    assert names(events) == ["run_started", "plan_ready", "subtask_started", "subtask_completed", "run_completed"]
    assert run.status == "completed" and run.final_output == "the answer"
    # 120 tokens in at $2 and 80 out at $10 per million.
    assert run.run_stats.actual_cost_usd == pytest.approx(0.00104)
    assert run.run_stats.counts_every_call


@pytest.mark.parametrize("bad", ["error", "empty", "refusal", "timeout"])
async def test_unusable_reply_goes_to_the_other_provider(play, reply, mock_settings, mock_runner, bad):
    async def never(**kwargs):
        await asyncio.sleep(5)

    first = {
        "error": RuntimeError("HTTP 529"), "empty": reply("  "), "refusal": reply("", stop_reason="refusal"), "timeout": never,
    }[bad]
    events, run = await play(first, reply("fine"), settings=mock_settings(request_timeout_seconds=0.02))

    assert models(run) == [SONNET, SOL]
    assert run.status == "completed" and run.final_output == "fine"
    assert run.subtask_results[0].attempts[0].error
    [change] = [e.payload for e in events if e.event.value == "subtask_escalated"]
    assert change["action"] == "provider_fallback"
    # Refused and empty replies are billed; the others report no usage.
    assert run.subtask_results[0].attempts[0].cost_usd == (0.00104 if bad in ("empty", "refusal") else 0)


async def test_tries_every_model_from_the_start_tier_up_then_fails(play):
    _, run = await play(*[RuntimeError(f"down {n}") for n in range(4)])

    assert models(run) == [SONNET, SOL, "gpt-6.3-astra", "claude-opus-5-6"]
    assert run.status == "failed" and run.error == "Subtask task failed: down 3"
    assert run.subtask_results[0].status == PieceStatus.FAILED


async def test_cut_off_answer_is_split_written_in_order_and_joined(play, reply, cut, mock_runner):
    events, run = await play(cut, reply(PLAN), reply("one"), reply("two"), reply("three"), task="Long task.")

    assert run.final_output == "one\n\ntwo\n\nthree"
    assert [piece.status.value for piece in run.subtask_results] == ["split", "completed", "completed", "completed"]
    assert models(run) == [SONNET] * 4
    sent = calls(mock_runner)
    assert sent[1]["system_prompt"] == planner.PLANNER_SYSTEM and sent[1]["model_id"] == SONNET
    assert "one\n\ntwo" in sent[4]["user_prompt"] and "Write section 3 of 3 now: Part three" in sent[4]["user_prompt"]
    assert all("Long task." in call["user_prompt"] and "half an ans" not in call["user_prompt"] for call in sent)
    # Five equal calls, the cut-off reply and the plan included.
    assert run.run_stats.actual_cost_usd == pytest.approx(5 * 0.00104)
    assert run.run_stats.planning_cost_usd == pytest.approx(0.00104)
    assert run.run_stats.tokens_used == 5 * 200
    assert names(events).count("plan_ready") == names(events).count("task_split") == 1


async def test_splitting_stays_with_the_provider_that_was_working(play, reply, mock_runner):
    await play(RuntimeError("Claude is down"), reply("half", stop_reason="length"), reply(PLAN), *[reply("x")] * 3)

    assert [call["model_id"] for call in calls(mock_runner)] == [SONNET, SOL, SOL, SOL, SOL, SOL]


async def test_bad_plan_is_retried_with_the_other_provider_and_both_are_counted(play, reply, cut, mock_runner):
    _, run = await play(cut, reply('{"sections": ["only one"]}'), reply(PLAN), *[reply("x")] * 3)

    assert [call["model_id"] for call in calls(mock_runner)][1:3] == [SONNET, SOL]
    assert run.status == "completed"
    assert run.run_stats.planning_cost_usd == pytest.approx(2 * 0.00104)


async def test_failed_split_fails_the_run_but_keeps_its_cost(play, reply, cut):
    _, run = await play(cut, reply("no plan"), RuntimeError("down"))

    assert run.status == "failed" and run.error.startswith("Subtask task failed:") and "down" in run.error  # the last reason
    assert run.subtask_results[0].status == PieceStatus.FAILED
    assert run.run_stats.actual_cost_usd == pytest.approx(2 * 0.00104)


async def test_section_is_never_split_again(play, reply, cut):
    _, run = await play(cut, reply(PLAN), cut, reply("one"), reply("two"), reply("three"))

    assert run.status == "completed" and run.final_output == "one\n\ntwo\n\nthree"
    assert models(run) == [SONNET, SONNET, SOL, SONNET, SONNET]


async def test_budget_cap_sends_the_remaining_sections_to_tier_one(play, reply, cut):
    # The first reply and the plan cost $0.00208 together, so the cap is passed by the first section.
    events, run = await play(cut, reply(PLAN), *[reply("x")] * 3, budget_cap_usd=0.003)

    assert models(run) == [SONNET, SONNET, "claude-haiku-5-5", "claude-haiku-5-5"]
    assert [piece.status.value for piece in run.subtask_results] == [
        "split", "completed", "completed_degraded", "completed_degraded"]
    assert run.status == "completed" and run.budget_locked


async def test_budget_locked_section_does_not_climb(play, reply, cut):
    _, run = await play(cut, reply(PLAN), RuntimeError("a"), RuntimeError("b"), budget_cap_usd=0.001)

    assert models(run) == [SONNET, "claude-haiku-5-5", "gpt-6-luna"]
    assert run.status == "failed"


@pytest.mark.parametrize("stop_during", [1, 2, 3])
async def test_stopping_a_run_sends_no_more_calls(play, reply, cut, mock_runner, stop_during):
    """Stopped during the only answer, the plan, or the first section."""
    script = [cut if stop_during > 1 else reply("done"), reply(PLAN), reply("one")][:stop_during]
    hub = {}

    def stopping(response):
        def call(**kwargs):
            hub["hub"].cancel("run_1")
            return response
        return call

    script[-1] = stopping(script[-1])
    events, run = await play(*script, before=lambda coordinator: hub.update(hub=coordinator.event_hub))

    assert mock_runner.generate.await_count == stop_during
    assert names(events)[-1] == "run_failed" and run.error == "Run cancelled by user"
    assert run.run_stats.actual_cost_usd == pytest.approx(stop_during * 0.00104)


async def test_quality_sets_the_first_model(play, reply, mock_runner):
    await play(reply("x"), quality_floor=QualityFloor.HIGH)
    assert calls(mock_runner)[0]["model_id"] == "claude-opus-5-6"


@pytest.mark.parametrize("final", [s for s in PieceStatus if s != PieceStatus.PENDING])
def test_a_settled_piece_never_changes(subtask_result_factory, final):
    piece = subtask_result_factory()
    piece.settle(final)
    for status in PieceStatus:
        with pytest.raises(ValueError):
            piece.settle(status)
    assert piece.status == final and set(PIECE_EDGES) == set(PieceStatus)


@pytest.mark.parametrize("text", ['{"sections": []}', '{"sections": ["a"]}', '{"sections": ["a", " "]}', '{"sections": "ab"}',
                                  '["a", "b"]', '{"sections": ["a","b","c","d","e","f","g"]}', "none"])
def test_unusable_plans_are_refused(text):
    with pytest.raises(ValueError):
        planner.parse_sections(text)


def test_fenced_plan_is_read():
    assert planner.parse_sections('```json\n{"sections": ["a", " b "]}\n```') == ["a", "b"]
