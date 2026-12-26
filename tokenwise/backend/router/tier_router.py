from __future__ import annotations

from tokenwise.backend.models.schemas import ModelProfile, Provider, QualityFloor, RouteDecision

FIRST_TIER = {QualityFloor.LOW: 1, QualityFloor.MEDIUM: 2, QualityFloor.HIGH: 3}


class TierRouter:
    def __init__(self, registry: dict[str, ModelProfile]) -> None:
        self.registry = registry

    def start(self, quality_floor: QualityFloor) -> RouteDecision:
        tier = FIRST_TIER[quality_floor]
        return self._route(tier, Provider.ANTHROPIC, f"{quality_floor.value} quality starts at Tier {tier}")

    def alternate_provider(self, route: RouteDecision) -> RouteDecision:
        other = Provider.ANTHROPIC if route.provider == Provider.OPENAI else Provider.OPENAI
        return self._route(
            route.tier, other, f"Fallback to {other.value} at Tier {route.tier}", route.forced_by_budget
        )

    def escalate(self, route: RouteDecision) -> RouteDecision:
        tier = min(3, route.tier + 1)
        return self._route(tier, route.provider, f"Escalated from Tier {route.tier} to Tier {tier}")

    def at_tier(self, route: RouteDecision, tier: int) -> RouteDecision:
        return self._route(tier, route.provider, f"Planning at Tier {tier}")

    def force_tier_one(self, route: RouteDecision) -> RouteDecision:
        return self._route(1, route.provider, "budget cap reached; forcing Tier 1", forced_by_budget=True)

    def profile_for_route(self, route: RouteDecision) -> ModelProfile:
        return self.registry[route.model_alias]

    def _route(self, tier: int, provider: Provider, reason: str, forced_by_budget: bool = False) -> RouteDecision:
        profile = self.registry[f"tier{tier}_{provider.value}"]
        return RouteDecision(
            tier=tier,
            provider=provider,
            model_alias=profile.alias,
            model_id=profile.model_id,
            routing_reason=reason,
            forced_by_budget=forced_by_budget,
        )
