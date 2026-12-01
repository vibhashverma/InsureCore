"""Explicit, immutable rule versions. NEVER edit a published version; add a new one.
Changes to this file require code-owner review (see .github/CODEOWNERS)."""

from dataclasses import dataclass
from decimal import Decimal as D


@dataclass(frozen=True)
class RuleSet:
    version: str
    effective_from: str
    age_bands: tuple  # (max_age_inclusive, factor)
    region_factors: dict
    default_region_factor: D
    claim_loading_per_claim: D
    claim_loading_cap: D
    deductible_discount_k: D  # discount = min(cap, deductible/limit * k)
    deductible_discount_cap: D
    min_premium: D
    max_term_days: int
    max_future_start_days: int
    max_prior_claims_auto: int  # above => underwriting referral
    notes: str = ""


RULES = {
    "2025.1": RuleSet(
        "2025.1",
        "2025-01-01",
        ((25, D("1.30")), (40, D("1.00")), (55, D("1.15")), (200, D("1.40"))),
        {"NORTH": D("1.00"), "SOUTH": D("1.05"), "EAST": D("0.95"), "WEST": D("1.10"), "COASTAL": D("1.25")},
        D("1.00"),
        D("0.05"),
        D("0.25"),
        D("0.50"),
        D("0.15"),
        D("25.00"),
        366,
        90,
        3,
        "Original rating table.",
    ),
    "2026.1": RuleSet(
        "2026.1",
        "2026-01-01",
        ((25, D("1.25")), (40, D("1.00")), (55, D("1.12")), (200, D("1.35"))),
        {"NORTH": D("1.00"), "SOUTH": D("1.04"), "EAST": D("0.95"), "WEST": D("1.10"), "COASTAL": D("1.30")},
        D("1.00"),
        D("0.06"),
        D("0.30"),
        D("0.60"),
        D("0.20"),
        D("30.00"),
        366,
        60,
        2,
        "2026 refresh: coastal loading up, tighter referral threshold.",
    ),
}
CURRENT = "2026.1"


def get(version: str) -> RuleSet:
    if version not in RULES:
        raise KeyError(version)
    return RULES[version]
