from __future__ import annotations

import json

import httpx
import pytest

from tokenwise.backend.config import Settings, build_model_registry
from tokenwise.backend.execution import runner as runner_module
from tokenwise.backend.execution.runner import LLMRunner
from tokenwise.backend.models.schemas import Provider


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
        max_output_tokens=100,
    )


async def test_anthropic_request_has_no_temperature(http_runner):
    runner, sent = http_runner(anthropic_reply("done", "end_turn"))

    response = await generate(runner, Provider.ANTHROPIC, "claude-haiku-5-5")

    assert "temperature" not in sent[0]
    assert response.stop_reason == "end_turn"
    assert response.problem is None


def openai_reply(text: str | None, finish_reason: str) -> dict:
    return {"choices": [{"message": {"content": text}, "finish_reason": finish_reason}], "usage": {}}


async def test_openai_request_has_no_temperature(http_runner):
    runner, sent = http_runner(openai_reply("done", "stop"))

    response = await generate(runner, Provider.OPENAI, "gpt-6-luna")

    assert "temperature" not in sent[0]
    assert [message["role"] for message in sent[0]["messages"]] == ["system", "user"]
    assert response.problem is None


@pytest.mark.parametrize("provider, reply, cut_off, problem", [
    (Provider.OPENAI, openai_reply("half", "length"), True, "length"),
    (Provider.OPENAI, openai_reply(None, "content_filter"), False, "content_filter"),
    (Provider.OPENAI, openai_reply(None, "stop"), False, "empty"),
    (Provider.ANTHROPIC, anthropic_reply("half", "max_tokens"), True, "max_tokens"),
    (Provider.ANTHROPIC, anthropic_reply("", "refusal"), False, "refusal"),
    (Provider.ANTHROPIC, anthropic_reply("  ", "end_turn"), False, "empty"),
])
async def test_unusable_replies_are_named_and_never_resent(http_runner, provider, reply, cut_off, problem):
    """A hidden second call would cost money the run never reports."""
    runner, sent = http_runner(reply)

    response = await generate(runner, provider, "m")

    assert len(sent) == 1
    assert response.cut_off is cut_off
    assert problem in response.problem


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
