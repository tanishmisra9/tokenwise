from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from tokenwise.backend.main import create_app
from tokenwise.backend.models.schemas import LLMResponse, TokenUsage
from tokenwise.backend.runtime import TokenwiseCoordinator


class SmokeRunner:
    """Answers in one call, or is cut off first so that the task is split into two sections."""

    def __init__(self, *, split: bool = False) -> None:
        self.replies = ["half an ans", '{"sections": ["First half", "Second half"]}'] if split else []

    async def generate(self, **kwargs) -> LLMResponse:
        text = self.replies.pop(0) if self.replies else "written"
        return LLMResponse(
            output_text=text,
            usage=TokenUsage(input=2_000, output=500),
            latency_ms=200,
            stop_reason="max_tokens" if text == "half an ans" else "end_turn",
        )


def make_test_client(
    mock_settings,
    *,
    split=False,
):
    settings = mock_settings()
    coordinator = TokenwiseCoordinator(
        settings=settings,
        runner=SmokeRunner(split=split),
    )
    app = create_app(settings=settings, coordinator=coordinator, validate_provider_keys=False)
    return TestClient(app)


def collect_run_events(client: TestClient, request_body: dict) -> list[dict]:
    response = client.post("/run", json=request_body)
    assert response.status_code == 202
    run_id = response.json()["run_id"]
    events: list[dict] = []

    with client.websocket_connect(f"/runs/{run_id}") as websocket:
        while True:
            event = websocket.receive_json()
            events.append(event)
            if event["event"] in {"run_completed", "run_failed"}:
                break

    return events


def test_healthcheck_starts(mock_settings):
    with make_test_client(mock_settings) as client:
        response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_history_is_empty_initially(mock_settings):
    with make_test_client(mock_settings) as client:
        response = client.get("/history")

    assert response.status_code == 200
    assert response.json() == {
        "total_runs": 0,
        "total_tokens": 0,
        "total_spent_usd": 0.0,
        "runs": [],
    }


def test_successful_run_streams_and_persists_history(mock_settings):
    with make_test_client(mock_settings) as client:
        events = collect_run_events(
            client,
            {
                "task": "Prepare a concise client-ready answer.",
                "budget_cap_usd": 0.50,
                "quality_floor": "medium",
            },
        )
        history = client.get("/history").json()

    assert events[0]["event"] == "run_started"
    assert "plan_ready" in [event["event"] for event in events]
    assert events[-1]["event"] == "run_completed"
    assert history["total_runs"] == 1
    assert history["runs"][0]["status"] == "completed"


def test_split_and_budget_lock_events_are_streamed(mock_settings):
    with make_test_client(mock_settings, split=True) as client:
        events = collect_run_events(client, {"task": "Write a very long answer.", "budget_cap_usd": 0.001})

    names = [event["event"] for event in events]
    assert names.count("plan_ready") == names.count("task_split") == 1
    assert [e["payload"]["action"] for e in events if e["event"] == "subtask_escalated"] == ["budget_lock"] * 2
    assert events[-1]["payload"]["final_output"] == "written\n\nwritten"


def test_post_run_with_task_exceeding_two_thousand_chars_returns_422(mock_settings):
    with make_test_client(mock_settings) as client:
        response = client.post("/run", json={"task": "x" * 2001, "quality_floor": "medium"})

    assert response.status_code == 422


def test_websocket_for_unknown_run_id_closes_with_expected_code(mock_settings):
    with make_test_client(mock_settings) as client:
        with client.websocket_connect("/runs/run_missing") as websocket:
            with pytest.raises(WebSocketDisconnect) as excinfo:
                websocket.receive_json()

    assert excinfo.value.code == 4404


def test_delete_unknown_run_returns_404(mock_settings):
    with make_test_client(mock_settings) as client:
        response = client.delete("/runs/run_missing")

    assert response.status_code == 404



def test_saved_run_can_be_read_back_in_full(mock_settings):
    with make_test_client(mock_settings, split=True) as client:
        events = collect_run_events(client, {"task": "Read me back later.", "quality_floor": "low"})
        saved = client.get(f"/history/{events[0]['run_id']}").json()

    assert saved["task"] == "Read me back later."
    assert saved["status"] == "completed"
    assert saved["final_output"] == events[-1]["payload"]["final_output"]
    assert [piece["status"] for piece in saved["subtask_results"]] == ["split", "completed", "completed"]
    assert "max_tokens" in saved["subtask_results"][0]["attempts"][0]["error"]
    assert saved["subtask_results"][2]["subtask"]["depends_on"] == ["section_1"]
    assert saved["run_stats"]["planning_cost_usd"] > 0


def test_saved_run_with_unknown_id_returns_404(mock_settings):
    with make_test_client(mock_settings) as client:
        assert client.get("/history/run_missing").status_code == 404


def test_history_limit_returns_more_than_the_default(mock_settings, run_result_factory):
    with make_test_client(mock_settings) as client:
        store = client.app.state.coordinator.history_store
        for number in range(10):
            store.write_run(run_result_factory(run_id=f"run_{number}", subtask_results=[]))
        assert len(client.get("/history").json()["runs"]) == 8
        assert len(client.get("/history?limit=500").json()["runs"]) == 10
        assert client.get("/history?limit=0").status_code == 422


@pytest.mark.parametrize("path", ["/", "/ledger", "/runs/run_123", "/nowhere"])
def test_page_addresses_serve_the_app(mock_settings, path):
    with make_test_client(mock_settings) as client:
        response = client.get(path)
    assert response.status_code == 200
    assert '<div id="root">' in response.text


def test_missing_asset_is_still_a_404(mock_settings):
    with make_test_client(mock_settings) as client:
        assert client.get("/assets/missing.js").status_code == 404
