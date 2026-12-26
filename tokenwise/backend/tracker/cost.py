from __future__ import annotations

from tokenwise.backend.models.schemas import RunStats, SubTaskResult, TokenUsage


def compute_cost(usage: TokenUsage, pricing) -> float:
    return round(
        ((usage.input / 1_000_000) * pricing.input_per_million)
        + ((usage.output / 1_000_000) * pricing.output_per_million),
        6,
    )


def summarise_run_stats(
    subtask_results: list[SubTaskResult], *, planning_cost_usd: float = 0.0, planning_tokens: int = 0
) -> RunStats:
    attempts = [attempt for result in subtask_results for attempt in result.attempts]
    models_used: dict[str, int] = {}
    for attempt in attempts:
        models_used[attempt.model_alias] = models_used.get(attempt.model_alias, 0) + 1

    return RunStats(
        tokens_used=planning_tokens + sum(attempt.usage.total for attempt in attempts),
        actual_cost_usd=round(planning_cost_usd + sum(attempt.cost_usd for attempt in attempts), 6),
        planning_cost_usd=round(planning_cost_usd, 6),
        planning_tokens=planning_tokens,
        counts_every_call=True,
        models_used=models_used,
        escalations=sum(result.escalations for result in subtask_results),
    )
