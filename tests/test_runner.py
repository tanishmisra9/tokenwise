from __future__ import annotations

import json

import httpx
import pytest

from tokenwise.backend.agents.composer import ComposerAgent
from tokenwise.backend.agents.orchestrator import OrchestratorAgent
from tokenwise.backend.agents.validator import ValidatorAgent
from tokenwise.backend.config import Settings, build_model_registry
from tokenwise.backend.execution import runner as runner_module
from tokenwise.backend.execution.runner import LLMRunner
from tokenwise.backend.models.schemas import OutputFormat, Provider, RoutingHint


@pytest.fixture
def http_runner(monkeypatch, mock_settings):
    """An LLMRunner whose HTTP goes to a stub. Returns the runner and the request bodies it sent."""

    def _make(reply: dict) -> tuple[LLMRunner, list[dict]]:
        sent: list[dict] = []

        def handle(request: httpx.Request) -> httpx.Response:
            sent.append(json.loads(request.content))
            return httpx.Response(200, json=reply)

        real_client = httpx.AsyncClient
        monkeypatch.setattr(
            runner_module.httpx,
            "AsyncClient",
            lambda **kwargs: real_client(transport=httpx.MockTransport(handle), **kwargs),
        )
        return LLMRunner(mock_settings(openai_api_key="test", anthropic_api_key="test")), sent

    return _make


def anthropic_reply(text: str, stop_reason: str) -> dict:
    return {
        "content": [{"type": "text", "text": text}] if text else [],
        "usage": {"input_tokens": 10, "output_tokens": 5},
        "stop_reason": stop_reason,
    }


async def generate(runner: LLMRunner, provider: Provider, model_id: str):
    return await runner.generate(
        provider=provider,
        model_id=model_id,
        system_prompt="system",
        user_prompt="user",
    )


async def test_anthropic_request_has_no_temperature(http_runner):
    runner, sent = http_runner(anthropic_reply("done", "end_turn"))

    response = await generate(runner, Provider.ANTHROPIC, "claude-haiku-5-5")

    assert "temperature" not in sent[0]
    assert response.stop_reason == "end_turn"
    assert not response.cut_short


def openai_reply(text: str | None, finish_reason: str) -> dict:
    return {"choices": [{"message": {"content": text}, "finish_reason": finish_reason}], "usage": {}}


async def test_openai_request_has_no_temperature(http_runner):
    runner, sent = http_runner(openai_reply("done", "stop"))

    response = await generate(runner, Provider.OPENAI, "gpt-6-luna")

    assert "temperature" not in sent[0]
    assert [message["role"] for message in sent[0]["messages"]] == ["system", "user"]
    assert not response.cut_short


@pytest.mark.parametrize("finish_reason", ["length", "content_filter"])
async def test_empty_cut_short_openai_reply_is_not_resent(http_runner, finish_reason):
    runner, sent = http_runner(openai_reply(None, finish_reason))

    response = await generate(runner, Provider.OPENAI, "gpt-6-luna")

    assert len(sent) == 1
    assert response.cut_short


@pytest.mark.parametrize("stop_reason", ["refusal", "max_tokens"])
async def test_empty_cut_short_reply_is_not_resent(http_runner, stop_reason):
    runner, sent = http_runner(anthropic_reply("", stop_reason))

    response = await generate(runner, Provider.ANTHROPIC, "claude-haiku-5-5")

    assert len(sent) == 1
    assert response.cut_short


async def test_ordinary_empty_anthropic_reply_is_resent_once(http_runner):
    runner, sent = http_runner(anthropic_reply("", "end_turn"))

    await generate(runner, Provider.ANTHROPIC, "claude-haiku-5-5")

    assert len(sent) == 2


@pytest.mark.parametrize("provider, expected", [
    ("anthropic", [("claude-haiku-5-5", 0.10, 0.50), ("claude-sonnet-5-6", 2.00, 10.00), ("claude-opus-5-6", 4.00, 20.00)]),
    ("openai", [("gpt-6-luna", 0.10, 0.50), ("gpt-6.2-sol", 2.00, 10.00), ("gpt-6.3-astra", 8.00, 40.00)]),
])
def test_default_models_and_prices(monkeypatch, provider, expected):
    for tier in (1, 2, 3):
        monkeypatch.delenv(f"TOKENWISE_{provider.upper()}_TIER{tier}_MODEL_ID", raising=False)
    registry = build_model_registry(Settings(_env_file=None))

    assert [
        (
            registry[f"tier{tier}_{provider}"].model_id,
            registry[f"tier{tier}_{provider}"].pricing.input_per_million,
            registry[f"tier{tier}_{provider}"].pricing.output_per_million,
        )
        for tier in (1, 2, 3)
    ] == expected


@pytest.mark.parametrize("provider", list(Provider))
async def test_short_replies_leave_room_to_think(
    mock_runner, llm_response_factory, plan_factory, subtask_factory, provider
):
    mock_runner.queue_response(llm_response_factory(plan_factory().model_dump_json()))
    mock_runner.queue_response(llm_response_factory('{"passed": true, "reason": ""}'))

    await OrchestratorAgent(mock_runner, provider, "m").create_plan("task")
    await ValidatorAgent(mock_runner, provider, "m").validate(
        subtask_factory(), "text", RoutingHint.GENERAL_REASONING, OutputFormat.PARAGRAPH
    )
    await ComposerAgent(mock_runner, provider, "m").compose("task", [])

    limits = [call.kwargs["max_output_tokens"] for call in mock_runner.generate.await_args_list]
    assert limits == [5_000, 4_250, 5_200]
