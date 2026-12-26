from __future__ import annotations

from tokenwise.backend.models.schemas import TokenPricing, TokenUsage
from tokenwise.backend.tracker.cost import compute_cost, summarise_run_stats


def test_zero_tokens_costs_zero_dollars():
    pricing = TokenPricing(input_per_million=2.5, output_per_million=10.0)

    assert compute_cost(TokenUsage(input=0, output=0), pricing) == 0.0


def test_one_million_input_and_output_tokens_returns_exact_expected_cost():
    pricing = TokenPricing(input_per_million=2.5, output_per_million=10.0)

    assert compute_cost(TokenUsage(input=1_000_000, output=1_000_000), pricing) == 12.5


def test_summarise_run_stats_aggregates_multiple_subtask_results_correctly(
    subtask_factory,
    subtask_result_factory,
    attempt_factory,
):
    first = subtask_result_factory(
        subtask=subtask_factory(id="task_1"),
        attempts=[
            attempt_factory(
                tier=1,
                model_alias="tier1_openai",
                model_id="gpt-6-luna",
                usage=TokenUsage(input=100, output=50),
                cost_usd=0.1,
            )
        ],
        escalations=1,
    )
    second = subtask_result_factory(
        subtask=subtask_factory(id="task_2"),
        attempts=[
            attempt_factory(
                tier=2,
                model_alias="tier2_openai",
                model_id="gpt-6.2-sol",
                usage=TokenUsage(input=200, output=100),
                cost_usd=0.2,
            )
        ],
        escalations=2,
    )

    summary = summarise_run_stats([first, second])

    assert summary.tokens_used == 450
    assert summary.actual_cost_usd == 0.3
    assert summary.models_used == {"tier1_openai": 1, "tier2_openai": 1}
    assert summary.escalations == 3


def test_planning_is_part_of_the_total(subtask_result_factory, attempt_factory):
    result = subtask_result_factory(attempts=[attempt_factory(cost_usd=0.1, usage=TokenUsage(input=10, output=5))])

    summary = summarise_run_stats([result], planning_cost_usd=0.02, planning_tokens=7)

    assert summary.actual_cost_usd == 0.12
    assert summary.planning_cost_usd == 0.02
    assert summary.tokens_used == 22
    assert summary.counts_every_call
