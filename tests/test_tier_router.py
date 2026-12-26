from __future__ import annotations

import pytest

from tokenwise.backend.config import build_model_registry
from tokenwise.backend.models.schemas import Provider, QualityFloor
from tokenwise.backend.router.tier_router import TierRouter


@pytest.fixture
def router(mock_settings):
    return TierRouter(build_model_registry(mock_settings()))


@pytest.mark.parametrize("floor, tier, model", [
    (QualityFloor.LOW, 1, "claude-haiku-5-5"),
    (QualityFloor.MEDIUM, 2, "claude-sonnet-5-6"),
    (QualityFloor.HIGH, 3, "claude-opus-5-6"),
])
def test_quality_picks_the_first_model(router, floor, tier, model):
    route = router.start(floor)

    assert (route.tier, route.provider, route.model_id) == (tier, Provider.ANTHROPIC, model)


def test_escalate_keeps_the_provider_and_stops_at_tier_three(router):
    route = router.escalate(router.alternate_provider(router.start(QualityFloor.MEDIUM)))

    assert (route.tier, route.provider) == (3, Provider.OPENAI)
    assert router.escalate(route).tier == 3


def test_alternate_provider_keeps_the_tier_and_the_budget_lock(router):
    locked = router.force_tier_one(router.start(QualityFloor.HIGH))
    other = router.alternate_provider(locked)

    assert (other.tier, other.provider, other.forced_by_budget) == (1, Provider.OPENAI, True)
