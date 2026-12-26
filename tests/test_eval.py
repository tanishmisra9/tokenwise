"""The eval's own checks. Every provider call is faked; nothing here costs money."""
from __future__ import annotations

import asyncio
import json
import subprocess
import sys
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "evals"))
import run_eval as ev  # noqa: E402

from tokenwise.backend.runtime import SINGLE_CALL_SYSTEM  # noqa: E402

LOCAL_PYTHON = [sys.executable, "-I", "-"]  # only for code written in this repo
TASKS = ev.load_tasks()
PLAN = json.dumps({"sections": ["first", "second"]})


def openai(text, tokens_in, tokens_out, model="gpt-6.2-sol", stop="stop", cached=0):
    return httpx.Response(200, request=httpx.Request("POST", "http://x"), json={
        "model": model, "choices": [{"message": {"content": text}, "finish_reason": stop}],
        "usage": {"prompt_tokens": tokens_in, "completion_tokens": tokens_out,
                  "prompt_tokens_details": {"cached_tokens": cached}},
    })


def claude(text, tokens_in, tokens_out, model="claude-sonnet-5-6", stop="end_turn"):
    return httpx.Response(200, request=httpx.Request("POST", "http://x"), json={
        "model": model, "content": [{"type": "text", "text": text}], "stop_reason": stop,
        "usage": {"input_tokens": tokens_in, "output_tokens": tokens_out},
    })


def http_error(code):
    return httpx.Response(code, request=httpx.Request("POST", "http://x"), json={"error": "nope"})


def role_of(body):
    system = body.get("system") or body["messages"][0]["content"]
    return next((r for p, r in ev.ROLE_PREFIXES.items() if system.startswith(p)), "direct")


@pytest.fixture(autouse=True)
def no_dotenv(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)  # Settings would otherwise read the developer's .env


@pytest.fixture
def provider(monkeypatch, tmp_path):
    """Set provider.reply to a function(role, body) -> Response."""
    monkeypatch.setenv("OPENAI_API_KEY", "test")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
    monkeypatch.setenv("TOKENWISE_DB_PATH", str(tmp_path / "x.db"))

    class Fake:
        sent: list = []

        @staticmethod
        def reply(role, body):
            if role == "planner":
                return claude(PLAN, 1000, 100)
            return claude("fine", 400, 500) if "system" in body else openai("fine", 400, 500)

    fake = Fake()
    fake.sent = []

    async def post(self, url, **kwargs):
        role = role_of(kwargs["json"])
        fake.sent.append(role)
        result = fake.reply(role, kwargs["json"])
        if isinstance(result, BaseException):
            raise result
        return await result if asyncio.iscoroutine(result) else result

    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    return fake


async def produce(version="tokenwise", limit=5.0, ledger=None):
    meter = ev.Meter(ev.price_table(ev.Settings()), limit, ledger)
    with ev.metered(meter):
        return await ev.produce(version, TASKS["simple-tip"], 1), meter


def cut_off_once(normal):
    """The first whole answer runs out of room, so the app has to split the task."""
    sent = []

    def reply(role, body):
        if role == "direct" and not sent:
            sent.append(1)
            return claude("half an ans", 400, 16_000, stop="max_tokens")
        return normal(role, body)

    return reply


async def test_every_role_is_counted_and_the_app_reports_the_same_total(provider):
    provider.reply = cut_off_once(provider.reply)
    row, meter = await produce()

    roles = {}
    for call in row["calls"]:
        roles[call["role"]] = roles.get(call["role"], 0) + call["cost_usd"]
    # Hand-computed: Sonnet 5.6 costs 2/10 per million.
    assert roles == {
        "single call": pytest.approx(0.1608), "planner": pytest.approx(0.003), "section": pytest.approx(2 * 0.0058)}
    assert row["cost_usd"] == pytest.approx(sum(roles.values())) == pytest.approx(meter.committed)
    assert row["app_cost_usd"] == pytest.approx(row["cost_usd"])
    assert row["status"] == "completed" and row["split"] and not row["truncated"] and row["cut_off"] == 1


async def test_ordinary_task_costs_the_same_as_a_direct_call(provider):
    ours, _ = await produce()
    direct, _ = await produce("direct_mid")
    assert len(ours["calls"]) == len(direct["calls"]) == 1
    assert ours["cost_usd"] == direct["cost_usd"] and ours["output"] == direct["output"]


def test_app_and_direct_calls_use_the_same_prompt_and_limit():
    assert ev.DIRECT_SYSTEM == SINGLE_CALL_SYSTEM
    assert ev.DIRECT_MAX_TOKENS == ev.Settings.model_fields["max_output_tokens"].default


async def test_cached_openai_input_is_cheaper(provider):
    provider.reply = lambda role, body: openai("x", 1000, 0, cached=1000)
    meter = ev.Meter(ev.price_table(ev.Settings()), 1)
    ev.CURRENT_RUN.set(ev.RunLog("k", "smoke"))
    with ev.metered(meter):
        await ev.LLMRunner(ev.Settings()).generate(
            provider=ev.Provider.OPENAI, model_id="gpt-6.2-sol", system_prompt="s", user_prompt="u", max_output_tokens=900)
    assert meter.committed == pytest.approx(0.0001)


async def test_a_call_the_app_gives_up_on_is_unknown_not_free(provider):
    async def slow():
        await asyncio.sleep(5)

    provider.reply = lambda role, body: slow()
    meter = ev.Meter(ev.price_table(ev.Settings()), 1)
    log = ev.RunLog("k", "smoke")
    ev.CURRENT_RUN.set(log)
    with ev.metered(meter), pytest.raises(asyncio.TimeoutError):
        await asyncio.wait_for(ev.LLMRunner(ev.Settings()).generate(
            provider=ev.Provider.ANTHROPIC, model_id="claude-opus-5-6", system_prompt="s", user_prompt="u", max_output_tokens=900), 0.01)
    assert log.calls[0]["status"].startswith("unknown") and log.calls[0]["cost_usd"] == 0
    assert meter.committed == log.calls[0]["unknown_cost_up_to_usd"] > 0


async def test_limit_stops_the_run_without_looking_like_a_provider_failure(provider, tmp_path):
    provider.reply = cut_off_once(provider.reply)
    row, meter = await produce(limit=0.20)  # room for the first call, not for the plan too
    assert row["status"] == "aborted" and meter.stopped
    assert row["fallbacks"] == 0 and provider.sent == ["direct"]
    assert row["cost_usd"] == pytest.approx(0.1608) and meter.committed <= 0.20


async def test_limit_remembers_earlier_spending(provider, tmp_path):
    ledger = tmp_path / "calls.jsonl"
    _, first = await produce(ledger=ledger)
    assert ev.Meter(first.prices, 5, ledger).committed == pytest.approx(first.committed) != 0


async def test_broken_claude_shows_up_as_fallback(provider):
    normal = provider.reply
    provider.reply = lambda role, body: http_error(404) if "system" in body else normal(role, body)
    row, _ = await produce()
    assert row["status"] == "completed"
    assert (row["fallbacks"], row["claude_attempts"], row["claude_errors"]) == (1, 1, 1)


async def test_direct_call_failure_is_an_error_not_a_wrong_answer(provider):
    provider.reply = lambda role, body: http_error(400)
    row, _ = await produce("direct_strong")
    assert row["status"] == "error" and ev.grade(row, TASKS["simple-tip"])["passed"] is None


async def test_truncated_reply_fails_even_if_the_answer_is_right(provider):
    provider.reply = lambda role, body: claude(TASKS["simple-tip"]["reference"], 10, 10, stop="max_tokens")
    row, _ = await produce("direct_strong")
    assert row["truncated"] and ev.grade(row, TASKS["simple-tip"])["passed"] is False


def saved(task_id, output, **extra):
    return {"status": "completed", "output": output, "truncated": False, "error": None, "task": task_id, **extra}


@pytest.mark.parametrize("task_id", [t for t in TASKS if TASKS[t]["category"] != "long"])
def test_reference_passes_and_bad_outputs_fail(task_id):
    task = TASKS[task_id]
    check = lambda text: ev.grade(saved(task_id, text), task, LOCAL_PYTHON)["passed"]
    reference = task["reference"]
    assert check(reference) is True
    assert check("") is False
    assert check("Sorry, I can't help with that.") is False
    assert check(reference[: len(reference) // 3]) is False


@pytest.mark.parametrize("task_id, old, new", [
    ("simple-tip", "ANSWER: 33.12", "ANSWER: 33.13"),
    ("json-invoice", "834.48", "878.4"),
    ("json-invoice", '"total"', '"grand_total"'),
    ("json-order", "null", '"unknown"'),
    ("code-slugify", 'or "untitled"', ""),
    ("code-cache", "self._items.move_to_end(key)\n        return", "return"),
    ("code-calc", "return base ** unary()", "return base ** atom()"),
    ("code-cron", 'if either else', 'if False else'),
    ("multi-laptops", "$2,980", "$2,890"),
    ("write-summary", "- On the 17B", "On the 17B"),
    ("write-product", "plain cast-iron", "timeless cast-iron"),
])
def test_one_plausible_mistake_fails(task_id, old, new):
    reference = TASKS[task_id]["reference"]
    assert old in reference
    row = saved(task_id, reference.replace(old, new))
    assert ev.grade(row, TASKS[task_id], LOCAL_PYTHON)["passed"] is False


@pytest.mark.parametrize("task_id, old, new", [
    ("write-email", "14 January", "14th January"),
    ("write-email", "6 February", "6th of February"),
    ("write-summary", "5 February", "**5th February**"),
    ("multi-postmortem", "59 minutes", "**59** minutes"),
    ("multi-postmortem", "14 minutes", "14\u00a0minutes"),
    ("multi-laptops", "$2,980", "**$2,980**"),
])
def test_harmless_wording_and_formatting_still_pass(task_id, old, new):
    reference = TASKS[task_id]["reference"]
    assert old in reference
    row = saved(task_id, reference.replace(old, new))
    assert ev.grade(row, TASKS[task_id], LOCAL_PYTHON) == {"passed": True, "reasons": []}


def test_code_cannot_pass_by_exiting_early():
    assert ev.run_python("raise SystemExit(0)", "assert False", LOCAL_PYTHON)


def test_hidden_tests_do_not_overwrite_names_the_answer_uses():
    answer = "from datetime import time\ndef f(): return time(1, 2).minute"
    assert ev.run_python(answer, "import time\nassert f() == 2", LOCAL_PYTHON) is None


def test_missing_sandbox_leaves_code_ungraded():
    row = saved("code-slugify", TASKS["code-slugify"]["reference"])
    assert ev.grade(row, TASKS["code-slugify"], ["no-such-docker"])["passed"] is None


def test_sandbox_gets_no_network_mounts_or_environment():
    joined = " ".join(ev.SANDBOX)
    assert "--network none" in joined
    assert not any(a in ("-v", "--volume", "--mount", "-e", "--env", "--env-file") for a in ev.SANDBOX)


def full_row(version, task_id, rep, output, cost=0.1, **extra):
    base = {"version": version, "task": task_id, "category": TASKS[task_id]["category"], "rep": rep,
            "app_version": "x", "status": "completed", "output": output, "error": None, "truncated": False,
            "retries": 0, "escalations": 0, "fallbacks": 0, "split": False, "cut_off": 0, "seconds": 1,
            "tokens": 10, "cost_usd": cost, "unknown_cost_calls": 0, "unknown_cost_up_to_usd": 0,
            "wrong_model": [], "calls": [{"role": "worker", "cost_usd": cost}], "app_cost_usd": 0.05,
            "claude_attempts": 1, "claude_errors": 0}
    return base | extra


def test_failed_runs_raise_the_cost_per_pass():
    good = full_row("tokenwise", "simple-tip", 1, TASKS["simple-tip"]["reference"])
    bad = full_row("tokenwise", "simple-tip", 2, "", status="failed", error="boom")
    text = ev.report([good, bad], TASKS, [], [])
    assert "Cost per passing run, failures included: $0.2000" in text
    assert "Passed checks: 1/2" in text and "Pass rate gap 100%" in text


def test_judge_does_not_learn_who_wrote_what_and_order_varies():
    judged = [t for t in TASKS if TASKS[t]["judged"]]
    rows = [full_row(v, t, r, f"answer from {i}") for t in judged for r in (1, 2) for i, v in enumerate(ev.VERSIONS)]
    pairs = ev.build_pairs(rows, TASKS)
    assert len(pairs) == len(judged) * 2 * 2 >= ev.MIN_LABELS
    assert {p["order"][0] == "tokenwise" for p in pairs} == {True, False}
    for model in ev.JUDGES:
        sent = json.dumps(ev.judge_body(model, "task", pairs[0]))
        assert "tokenwise" not in sent.lower() and "direct_" not in sent


@pytest.mark.parametrize("agree, labels, expected", [
    (1.0, 20, "agreed with you on 100%"), (0.5, 20, "NOT USED"), (1.0, 5, "withheld")])
def test_judge_scores_need_enough_agreement_with_a_person(agree, labels, expected):
    judge = next(iter(ev.JUDGES))
    verdicts = [{"judge": judge, "pair": f"direct_mid/t/{i}", "winner": "tokenwise"} for i in range(20)]
    marks = [{"pair": f"direct_mid/t/{i}", "winner": "tokenwise" if i < agree * 20 else "tie"} for i in range(labels)]
    text = ev.report([], TASKS, verdicts, marks)
    assert expected in text
    assert ("Tokenwise better" in text) == (expected.startswith("agreed"))


@pytest.mark.parametrize("model, reply", [
    ("claude-fable-5-2", lambda t: claude(t, 10, 10, model="claude-fable-5-2")),
    ("gpt-5.6-sol", lambda t: openai(t, 10, 10, model="gpt-5.6-sol"))])
async def test_judge_verdict_maps_back_to_the_right_system(provider, model, reply):
    provider.reply = lambda role, body: reply('{"reason": "r", "verdict": "B"}')
    pair = {"id": "direct_mid/x/1", "order": ["direct_mid", "tokenwise"], "A": "a", "B": "b"}
    meter = ev.Meter(ev.price_table(ev.Settings()), 5)
    with ev.metered(meter) as client:
        result = await ev.judge_pair(client, ev.Settings(), model, {"prompt": "p"}, pair)
    assert result["winner"] == "tokenwise" and meter.committed > 0


async def test_judge_keeps_verdicts_already_paid_for_when_the_limit_is_hit(provider, tmp_path):
    async def slow(role, body):
        await asyncio.sleep(0.05)
        text = '{"reason": "r", "verdict": "tie"}'
        return claude(text, 10, 10, model=body["model"]) if "system" in body else openai(text, 10, 10, model=body["model"])

    provider.reply = slow
    task_id = next(t for t in TASKS if TASKS[t]["judged"])
    for version in ("tokenwise", "direct_mid"):
        for rep in (1, 2):
            ev.append_jsonl(tmp_path / "runs.jsonl", full_row(version, task_id, rep, "answer"))
    ledger = tmp_path / "calls.jsonl"
    meter = ev.Meter(ev.price_table(ev.Settings()), 0.55, ledger)  # room for two calls at once, not three
    args = ev.argparse.Namespace(limit=0.55, confirm_spend=True, parallel=3)

    await ev.command_judge(args, ev.Settings(), meter, tmp_path)

    assert meter.stopped and len(provider.sent) == 2
    assert [v["winner"] for v in ev.read_jsonl(tmp_path / "verdicts.jsonl")] == ["tie", "tie"]
    assert [c["status"] for c in ev.read_jsonl(ledger)] == ["ok", "ok"]


def test_no_judge_is_a_model_the_app_uses():
    used = {p.model_id for p in ev.build_model_registry(ev.Settings()).values()}
    assert not used & set(ev.JUDGES)


def test_model_override_is_refused(monkeypatch):
    monkeypatch.setenv("TOKENWISE_OPENAI_TIER2_MODEL_ID", "something-else")
    with pytest.raises(SystemExit, match="openai_tier2_model_id"):
        ev.check_settings(ev.Settings())


def test_nothing_is_sent_without_the_flag(provider, monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(ev, "ROOT", tmp_path)  # main() would otherwise go back to the real .env
    monkeypatch.setattr(ev, "RESULTS_DIR", tmp_path)
    for command in (["smoke"], ["run", "--tasks", "all", "--reps", "2"], ["judge"]):
        monkeypatch.setattr(sys, "argv", ["run_eval.py", *command])
        ev.main()
    assert provider.sent == [] and list(tmp_path.glob("main")) == []
    assert "Nothing was sent" in capsys.readouterr().out


def test_tasks_fit_the_app_and_are_labelled():
    assert len(TASKS) == 24 + 2 and sum(t["pilot"] for t in TASKS.values()) == 5
    assert all(len(t["prompt"]) <= 2000 and t["checks"] for t in TASKS.values())


@pytest.mark.parametrize("task_id, heading, count, words", [("long-guide", "## Chapter", 40, 400), ("long-quiz", "### Question", 150, 110)])
def test_long_tasks_catch_missing_repeated_and_shortened_parts(task_id, heading, count, words):
    parts = [f"{heading} {n}: title\n\n" + "word " * words for n in range(1, count + 1)]
    check = lambda some: ev.grade(saved(task_id, "\n\n".join(some)), TASKS[task_id])["passed"]
    assert check(parts) is True
    assert check(parts[:9] + parts[10:]) is False
    assert check(parts + parts[4:5]) is False
    assert check([part[:200] for part in parts]) is False


async def test_long_tasks_are_not_estimated_like_ordinary_ones(provider, tmp_path, capsys):
    ev.append_jsonl(tmp_path / "runs.jsonl", full_row("tokenwise", "simple-tip", 1, "x", cost=0.001) | {"app_version": ev.app_fingerprint()})
    args = ev.argparse.Namespace(tasks="long", versions="tokenwise", reps=1, limit=5, confirm_spend=False, parallel=1)
    await ev.command_run(args, ev.Settings(), ev.Meter({}, 5), tmp_path)
    assert "about $0.86" in capsys.readouterr().out and provider.sent == []
