from __future__ import annotations

import time

import httpx

from tokenwise.backend.config import Settings
from tokenwise.backend.models.schemas import LLMResponse, Provider, TokenUsage


# Claude's thinking counts toward max_tokens, so short replies need room on top of their own length.
CLAUDE_THINKING_ROOM = 4_000


def reply_limit(provider: Provider, reply_tokens: int) -> int:
    return reply_tokens + CLAUDE_THINKING_ROOM if provider == Provider.ANTHROPIC else reply_tokens


class LLMRunner:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.timeout = httpx.Timeout(settings.request_timeout_seconds)

    async def generate(
        self,
        *,
        provider: Provider,
        model_id: str,
        system_prompt: str,
        user_prompt: str,
        max_output_tokens: int = 900,
        temperature: float = 0.2,
        json_mode: bool = False,
    ) -> LLMResponse:
        async def invoke_once() -> LLMResponse:
            if provider == Provider.OPENAI:
                return await self._call_openai(
                    model_id=model_id,
                    system_prompt=system_prompt,
                    user_prompt=user_prompt,
                    max_output_tokens=max_output_tokens,
                    temperature=temperature,
                    json_mode=json_mode,
                )
            return await self._call_anthropic(
                model_id=model_id,
                system_prompt=system_prompt,
                user_prompt=user_prompt,
                max_output_tokens=max_output_tokens,
            )

        response = await invoke_once()
        if response.output_text.strip() or response.cut_short:
            return response

        retry_response = await invoke_once()
        if retry_response.output_text.strip():
            return retry_response
        return retry_response

    async def _call_openai(
        self,
        *,
        model_id: str,
        system_prompt: str,
        user_prompt: str,
        max_output_tokens: int,
        temperature: float,
        json_mode: bool,
    ) -> LLMResponse:
        if not self.settings.openai_api_key:
            raise RuntimeError("OPENAI_API_KEY is required.")

        is_o1_family = model_id.startswith("o1")

        if is_o1_family:
            messages = [{"role": "user", "content": f"{system_prompt}\n\n{user_prompt}"}]
        else:
            messages = [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ]

        payload = {
            "model": model_id,
            "messages": messages,
            "max_completion_tokens": max_output_tokens,
        }
        if not is_o1_family:
            payload["temperature"] = temperature
        if json_mode:
            payload["response_format"] = {"type": "json_object"}

        start = time.perf_counter()
        async with httpx.AsyncClient(timeout=self.timeout) as client:
            response = await client.post(
                f"{self.settings.openai_base_url}/chat/completions",
                headers={
                    "Authorization": f"Bearer {self.settings.openai_api_key}",
                    "Content-Type": "application/json",
                },
                json=payload,
            )
        latency_ms = int((time.perf_counter() - start) * 1000)
        response.raise_for_status()
        body = response.json()
        content = body["choices"][0]["message"]["content"]
        usage = body.get("usage", {})
        return LLMResponse(
            output_text=content or "",
            usage=TokenUsage(
                input=int(usage.get("prompt_tokens", 0)),
                output=int(usage.get("completion_tokens", 0)),
            ),
            latency_ms=latency_ms,
        )

    async def _call_anthropic(
        self,
        *,
        model_id: str,
        system_prompt: str,
        user_prompt: str,
        max_output_tokens: int,
    ) -> LLMResponse:
        if not self.settings.anthropic_api_key:
            raise RuntimeError("ANTHROPIC_API_KEY is required.")

        start = time.perf_counter()
        async with httpx.AsyncClient(timeout=self.timeout) as client:
            response = await client.post(
                f"{self.settings.anthropic_base_url}/messages",
                headers={
                    "x-api-key": self.settings.anthropic_api_key,
                    "anthropic-version": "2023-06-01",
                    "content-type": "application/json",
                },
                json={
                    "model": model_id,
                    "system": system_prompt,
                    "messages": [{"role": "user", "content": user_prompt}],
                    "max_tokens": max_output_tokens,
                },
            )
        latency_ms = int((time.perf_counter() - start) * 1000)
        response.raise_for_status()
        body = response.json()
        text_chunks = [block.get("text", "") for block in body.get("content", []) if block.get("type") == "text"]
        usage = body.get("usage", {})
        return LLMResponse(
            output_text="\n".join(chunk for chunk in text_chunks if chunk).strip(),
            usage=TokenUsage(
                input=int(usage.get("input_tokens", 0)),
                output=int(usage.get("output_tokens", 0)),
            ),
            latency_ms=latency_ms,
            stop_reason=body.get("stop_reason"),
        )
