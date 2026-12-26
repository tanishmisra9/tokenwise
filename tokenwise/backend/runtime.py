from __future__ import annotations

import asyncio
import logging
import time
import uuid
from dataclasses import dataclass, field

import httpx

from tokenwise.backend.agents import planner
from tokenwise.backend.config import Settings, build_model_registry
from tokenwise.backend.execution.runner import LLMRunner
from tokenwise.backend.models.schemas import (
    ExecutionPlan,
    LLMResponse,
    PieceStatus,
    RouteDecision,
    RunEvent,
    RunEventType,
    RunRequest,
    RunResult,
    SubTask,
    SubTaskAttempt,
    SubTaskResult,
    utcnow_iso,
)
from tokenwise.backend.router.tier_router import TierRouter
from tokenwise.backend.tracker.cost import compute_cost, summarise_run_stats
from tokenwise.backend.tracker.history import HistoryStore

logger = logging.getLogger(__name__)

WHOLE = "task"  # id of the piece that answers the whole task in one call
SINGLE_CALL_SYSTEM = (
    "You are an expert assistant. Complete the user's task fully and accurately, "
    "following every stated constraint and output format."
)


@dataclass
class StreamState:
    backlog: list[RunEvent] = field(default_factory=list)
    subscribers: list[asyncio.Queue[RunEvent | None]] = field(default_factory=list)
    closed: bool = False
    cancelled: bool = False
    last_event_at: float = field(default_factory=time.monotonic)


class RunEventHub:
    def __init__(self, cleanup_ttl_seconds: int = 600) -> None:
        self._streams: dict[str, StreamState] = {}
        self.cleanup_ttl_seconds = cleanup_ttl_seconds

    def ensure_run(self, run_id: str) -> StreamState:
        return self._streams.setdefault(run_id, StreamState())

    async def publish(self, run_id: str, event: RunEvent) -> None:
        stream = self.ensure_run(run_id)
        stream.backlog.append(event)
        stream.last_event_at = time.monotonic()
        for queue in list(stream.subscribers):
            await queue.put(event)
        if event.event in {RunEventType.RUN_COMPLETED, RunEventType.RUN_FAILED}:
            stream.closed = True

    def subscribe(self, run_id: str) -> tuple[list[RunEvent], asyncio.Queue[RunEvent | None], bool]:
        stream = self.ensure_run(run_id)
        queue: asyncio.Queue[RunEvent | None] = asyncio.Queue()
        stream.subscribers.append(queue)
        return list(stream.backlog), queue, stream.closed

    def unsubscribe(self, run_id: str, queue: asyncio.Queue[RunEvent | None]) -> None:
        stream = self._streams.get(run_id)
        if not stream:
            return
        if queue in stream.subscribers:
            stream.subscribers.remove(queue)

    def is_closed(self, run_id: str) -> bool:
        stream = self._streams.get(run_id)
        return bool(stream and stream.closed)

    def has_run(self, run_id: str) -> bool:
        return run_id in self._streams

    def cancel(self, run_id: str) -> bool:
        stream = self._streams.get(run_id)
        if not stream:
            return False

        stream.cancelled = True
        stream.last_event_at = time.monotonic()
        for queue in list(stream.subscribers):
            queue.put_nowait(None)
        return True

    def is_cancelled(self, run_id: str) -> bool:
        stream = self._streams.get(run_id)
        return bool(stream and stream.cancelled)

    async def cleanup_expired(self) -> None:
        now = time.monotonic()
        expired_run_ids = [
            run_id
            for run_id, stream in self._streams.items()
            if stream.closed and now - stream.last_event_at > self.cleanup_ttl_seconds
        ]
        for run_id in expired_run_ids:
            del self._streams[run_id]


class TokenwiseCoordinator:
    def __init__(
        self,
        *,
        settings: Settings,
        history_store: HistoryStore | None = None,
        event_hub: RunEventHub | None = None,
        runner: LLMRunner | None = None,
    ) -> None:
        self.settings = settings
        self.history_store = history_store or HistoryStore(
            str(settings.resolved_db_path),
            recent_runs_limit=settings.recent_runs_limit,
        )
        self.event_hub = event_hub or RunEventHub()
        self.runner = runner or LLMRunner(settings)
        self.router = TierRouter(build_model_registry(settings))

    def new_run_id(self) -> str:
        return f"run_{uuid.uuid4().hex[:10]}"

    async def history_response(self, limit: int | None = None):
        return self.history_store.get_history_response(limit)

    async def run(self, run_id: str, request: RunRequest) -> None:
        """Answers the task in one call. Only an answer cut off for length is split into sections."""
        self.event_hub.ensure_run(run_id)
        result = RunResult(
            run_id=run_id,
            task=request.task,
            started_at=utcnow_iso(),
            budget_cap_usd=request.budget_cap_usd,
        )
        try:
            await self._emit(
                run_id,
                RunEventType.RUN_STARTED,
                {
                    "task": request.task,
                    "budget_cap_usd": request.budget_cap_usd,
                    "quality_floor": request.quality_floor.value,
                },
            )
            whole = SubTaskResult(
                subtask=SubTask(id=WHOLE, description="The whole task"),
                route=self.router.start(request.quality_floor),
            )
            result.plan = ExecutionPlan(subtasks=[whole.subtask])
            result.subtask_results = [whole]
            await self._emit(run_id, RunEventType.PLAN_READY, self._plan_payload([whole]))

            if await self._run_piece(result, whole, SINGLE_CALL_SYSTEM, request.task):
                result.final_output = whole.final_output
            else:
                result.final_output = await self._write_in_sections(result, whole)

            result.status = "completed"
            await self._finish(result, RunEventType.RUN_COMPLETED, {"final_output": result.final_output})
        except (asyncio.CancelledError, Exception) as exc:
            result.status = "failed"
            result.error = "Run cancelled by user" if isinstance(exc, asyncio.CancelledError) else str(exc)
            await self._finish(
                result,
                RunEventType.RUN_FAILED,
                {
                    "error": result.error,
                    "partial_outputs": {
                        piece.subtask.id: piece.final_output for piece in result.subtask_results if piece.final_output
                    },
                },
            )

    async def _finish(self, result: RunResult, event: RunEventType, payload: dict) -> None:
        result.completed_at = utcnow_iso()
        self._refresh_stats(result)
        self.history_store.write_run(result)
        result.history_stats = self.history_store.get_history_stats()
        await self._emit(
            result.run_id,
            event,
            {
                **payload,
                "run_stats": result.run_stats.model_dump(mode="json"),
                "history_stats": result.history_stats.model_dump(mode="json"),
            },
        )

    async def _write_in_sections(self, result: RunResult, whole: SubTaskResult) -> str:
        cut_off = whole.attempts[-1]
        try:
            sections = await self._plan_sections(result, whole.route)
        except RuntimeError as exc:
            whole.settle(PieceStatus.FAILED)
            raise RuntimeError(f"Subtask {whole.subtask.id} failed: {exc}") from exc

        pieces: list[SubTaskResult] = []
        for number, section in enumerate(sections, start=1):
            previous = pieces[-1] if pieces else whole
            subtask = SubTask(id=f"section_{number}", description=section, depends_on=[previous.subtask.id])
            pieces.append(SubTaskResult(subtask=subtask, route=whole.route))
        whole.settle(PieceStatus.SPLIT)
        result.subtask_results = [whole, *pieces]
        result.plan = ExecutionPlan(subtasks=[piece.subtask for piece in result.subtask_results])
        await self._emit(
            result.run_id,
            RunEventType.TASK_SPLIT,
            {
                "subtask_id": whole.subtask.id,
                "reason": cut_off.error,
                "cost_usd": cut_off.cost_usd,
                "latency_ms": cut_off.latency_ms,
                "run_stats": self._refresh_stats(result),
                **self._plan_payload(pieces),
            },
        )

        written: list[str] = []
        for piece in pieces:
            if result.run_stats.actual_cost_usd >= result.budget_cap_usd:
                result.budget_locked = True
                await self._change_route(
                    result,
                    piece,
                    self.router.force_tier_one(piece.route),
                    action="budget_lock",
                    reason="Run budget reached; unstarted subtasks forced to Tier 1.",
                )
            prompt = planner.section_prompt(result.task, sections, written)
            await self._run_piece(result, piece, planner.SECTION_SYSTEM, prompt)
            written.append(piece.final_output or "")
        return "\n\n".join(written)

    async def _plan_sections(self, result: RunResult, route: RouteDecision) -> list[str]:
        """Plans at Tier 2, first with the provider that was just working, then with the other."""
        first = self.router.at_tier(route, 2)
        problem = ""
        for candidate in (first, self.router.alternate_provider(first)):
            self._stop_if_cancelled(result)
            try:
                response = await self._call(
                    candidate, planner.PLANNER_SYSTEM, f"Task:\n{result.task}", planner.MAX_OUTPUT_TOKENS
                )
                result.run_stats.planning_cost_usd += compute_cost(
                    response.usage, self.router.profile_for_route(candidate).pricing
                )
                result.run_stats.planning_tokens += response.usage.total
                self._refresh_stats(result)
                if response.problem:
                    raise ValueError(response.problem)
                return planner.parse_sections(response.output_text)
            except Exception as exc:
                problem = str(exc) or type(exc).__name__
                logger.warning("Planning with %s failed: %s", candidate.model_id, problem)
        raise RuntimeError(f"The answer was too long for one reply, and splitting it failed: {problem}")

    async def _run_piece(self, result: RunResult, piece: SubTaskResult, system_prompt: str, user_prompt: str) -> bool:
        """Tries models until one gives a usable reply. False means the whole answer was cut off and needs splitting.

        Order: the other provider at the same tier, then one tier up, then the other provider there, and so on.
        """
        switched_provider = False
        while True:
            self._stop_if_cancelled(result)
            route = piece.route
            attempt = SubTaskAttempt(
                attempt_number=len(piece.attempts) + 1,
                tier=route.tier,
                provider=route.provider,
                model_alias=route.model_alias,
                model_id=route.model_id,
            )
            piece.attempts.append(attempt)
            await self._emit(
                result.run_id,
                RunEventType.SUBTASK_STARTED,
                {
                    "subtask_id": piece.subtask.id,
                    "description": piece.subtask.description,
                    "attempt_number": attempt.attempt_number,
                    "provider": route.provider.value,
                    "model": route.model_id,
                    "tier": route.tier,
                    "forced_by_budget": route.forced_by_budget,
                },
            )

            cut_off = False
            try:
                response = await self._call(route, system_prompt, user_prompt, self.settings.max_output_tokens)
                attempt.usage = response.usage
                attempt.latency_ms = response.latency_ms
                attempt.output_text = response.output_text.strip()
                attempt.cost_usd = compute_cost(response.usage, self.router.profile_for_route(route).pricing)
                attempt.error = response.problem
                cut_off = response.cut_off
            except Exception as exc:
                attempt.error = str(exc) or type(exc).__name__
            attempt.completed_at = utcnow_iso()
            stats = self._refresh_stats(result)

            if attempt.error is None:
                piece.final_output = attempt.output_text
                piece.settle(PieceStatus.DEGRADED if route.forced_by_budget else PieceStatus.COMPLETED)
                await self._emit(
                    result.run_id,
                    RunEventType.SUBTASK_COMPLETED,
                    {
                        "subtask_id": piece.subtask.id,
                        "output": piece.final_output,
                        "tokens": attempt.usage.model_dump(mode="json"),
                        "cost_usd": attempt.cost_usd,
                        "latency_ms": attempt.latency_ms,
                        "run_stats": stats,
                        "degraded": route.forced_by_budget,
                    },
                )
                self._stop_if_cancelled(result)
                return True

            if cut_off and piece.subtask.id == WHOLE:
                return False

            if not switched_provider:
                switched_provider = True
                next_route, action = self.router.alternate_provider(route), "provider_fallback"
            elif route.tier < 3 and not route.forced_by_budget:
                switched_provider = False
                next_route, action = self.router.escalate(route), "tier_up"
            else:
                piece.settle(PieceStatus.FAILED)
                raise RuntimeError(f"Subtask {piece.subtask.id} failed: {attempt.error}")
            piece.escalations += 1
            await self._change_route(result, piece, next_route, action=action, reason=attempt.error)

    async def _call(self, route: RouteDecision, system_prompt: str, user_prompt: str, limit: int) -> LLMResponse:
        seconds = self.settings.request_timeout_seconds
        try:
            return await asyncio.wait_for(
                self.runner.generate(
                    provider=route.provider,
                    model_id=route.model_id,
                    system_prompt=system_prompt,
                    user_prompt=user_prompt,
                    max_output_tokens=limit,
                ),
                timeout=seconds,
            )
        except (TimeoutError, httpx.TimeoutException) as exc:
            raise RuntimeError(f"The call timed out after {seconds:.1f}s.") from exc

    def _stop_if_cancelled(self, result: RunResult) -> None:
        if self.event_hub.is_cancelled(result.run_id):
            raise asyncio.CancelledError

    def _refresh_stats(self, result: RunResult) -> dict:
        result.run_stats = summarise_run_stats(
            result.subtask_results,
            planning_cost_usd=result.run_stats.planning_cost_usd,
            planning_tokens=result.run_stats.planning_tokens,
        )
        return result.run_stats.model_dump(mode="json")

    @staticmethod
    def _plan_payload(pieces: list[SubTaskResult]) -> dict:
        return {
            "subtasks": [piece.subtask.model_dump(mode="json") for piece in pieces],
            "routes": [{"subtask_id": piece.subtask.id, **piece.route.model_dump(mode="json")} for piece in pieces],
        }

    async def _change_route(
        self, result: RunResult, piece: SubTaskResult, to: RouteDecision, *, action: str, reason: str
    ) -> None:
        previous, piece.route = piece.route, to
        await self._emit(
            result.run_id,
            RunEventType.SUBTASK_ESCALATED,
            {
                "subtask_id": piece.subtask.id,
                "action": action,
                "reason": reason,
                "from_route": previous.model_dump(mode="json"),
                "to_route": to.model_dump(mode="json"),
            },
        )

    async def _emit(self, run_id: str, event_type: RunEventType, payload: dict) -> None:
        await self.event_hub.publish(run_id, RunEvent(event=event_type, run_id=run_id, payload=payload))
