from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timedelta, timezone

from tokenwise.backend.models.schemas import RunStats, TokenUsage


def test_empty_db_returns_zero_totals_and_empty_runs(mock_settings, history_store_factory):
    history_store = history_store_factory(mock_settings())

    response = history_store.get_history_response()

    assert response.total_runs == 0
    assert response.total_tokens == 0
    assert response.total_spent_usd == 0.0
    assert response.runs == []


def test_writing_run_and_reading_it_back_returns_correct_fields(
    mock_settings,
    history_store_factory,
    run_result_factory,
    subtask_factory,
    route_factory,
    attempt_factory,
    subtask_result_factory,
):
    history_store = history_store_factory(mock_settings())
    subtask = subtask_factory(id="task_1")
    result = run_result_factory(
        run_id="run_1",
        task="Summarize a brief",
        subtask_results=[
            subtask_result_factory(
                subtask=subtask,
                route=route_factory(),
                attempts=[
                    attempt_factory(
                        usage=TokenUsage(input=100, output=50),
                        cost_usd=0.1,
                    )
                ],
                final_output="Finished",
                status="completed",
            )
        ],
        run_stats=RunStats(
            tokens_used=150,
            actual_cost_usd=0.1,
        ),
    )

    history_store.write_run(result)
    response = history_store.get_history_response()

    assert response.total_runs == 1
    assert response.runs[0].run_id == "run_1"
    assert response.runs[0].actual_cost_usd == 0.1
    assert response.runs[0].tokens_used == 150


def test_run_saved_before_3_1_0_still_opens(mock_settings, history_store_factory, run_result_factory, subtask_result_factory, subtask_factory, attempt_factory):
    """Old rows hold savings, baselines and validator results, and their cost left some calls out."""
    settings = mock_settings()
    store = history_store_factory(settings)
    pieces = [subtask_result_factory(subtask=subtask_factory(id=f"task_{n}"), attempts=[attempt_factory(cost_usd=0.1)]) for n in (1, 2, 3)]
    store.write_run(run_result_factory(run_id="run_old", subtask_results=pieces, run_stats=RunStats(actual_cost_usd=0.3)))
    old_stats = {"tokens_used": 9, "actual_cost_usd": 0.3, "baseline_cost_usd": 1.0, "saved_usd": 0.7, "savings_pct": 70.0,
                 "models_used": {"tier1_openai": 3}, "escalations": 1}
    with sqlite3.connect(settings.db_path) as db:
        attempts = json.loads(db.execute("SELECT attempts_json FROM subtasks").fetchone()[0])
        attempts[0] |= {"baseline_cost_usd": 0.4, "validation": {"passed": False, "reason": "Too short."}}
        db.execute("UPDATE runs SET run_stats_json = ?", (json.dumps(old_stats),))
        db.execute("UPDATE subtasks SET status = 'completed_degraded', attempts_json = ?", (json.dumps(attempts),))

    run = store.get_run("run_old")

    assert [piece.status.value for piece in run.subtask_results] == ["completed_degraded"] * 3
    assert run.subtask_results[0].attempts[0].validation.reason == "Too short."
    assert run.run_stats.actual_cost_usd == 0.3 and not run.run_stats.counts_every_call
    assert store.list_recent_runs()[0].counts_every_call is False


def test_runs_from_previous_utc_days_are_excluded_from_daily_spend(
    mock_settings,
    history_store_factory,
    run_result_factory,
):
    history_store = history_store_factory(mock_settings())
    yesterday = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    history_store.write_run(
        run_result_factory(
            run_id="run_old",
            started_at=yesterday,
            completed_at=yesterday,
            run_stats=RunStats(actual_cost_usd=1.25),
        )
    )

    assert history_store.get_started_today_spend_utc() == 0.0


def test_daily_spend_sums_only_todays_runs(mock_settings, history_store_factory, run_result_factory):
    history_store = history_store_factory(mock_settings())
    today = datetime.now(timezone.utc).isoformat()
    yesterday = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    history_store.write_run(
        run_result_factory(
            run_id="run_today_1",
            started_at=today,
            completed_at=today,
            run_stats=RunStats(actual_cost_usd=0.75),
        )
    )
    history_store.write_run(
        run_result_factory(
            run_id="run_today_2",
            started_at=today,
            completed_at=today,
            run_stats=RunStats(actual_cost_usd=1.25),
        )
    )
    history_store.write_run(
        run_result_factory(
            run_id="run_yesterday",
            started_at=yesterday,
            completed_at=yesterday,
            run_stats=RunStats(actual_cost_usd=9.0),
        )
    )

    assert history_store.get_started_today_spend_utc() == 2.0

