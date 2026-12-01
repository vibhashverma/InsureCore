"""Pure calculation functions. All money uses Decimal, quantized to cents (ROUND_HALF_UP)."""

from datetime import date
from decimal import ROUND_HALF_UP
from decimal import Decimal as D

CENT = D("0.01")


def q(x: D) -> D:
    return x.quantize(CENT, rounding=ROUND_HALF_UP)


def age_on(dob: date, on: date) -> int:
    return on.year - dob.year - ((on.month, on.day) < (dob.month, dob.day))


def age_factor(rs, age: int) -> D:
    for max_age, f in rs.age_bands:
        if age <= max_age:
            return f
    return rs.age_bands[-1][1]


def term_days(start: date, end: date) -> int:
    return (end - start).days  # half-open [start, end)


def evaluate_eligibility(
    rs, *, age, product_min_age, product_max_age, requires_underwriting, term_start, term_end, today, prior_claims, risk_class
):
    reasons, refer = [], []
    if age < product_min_age or age > product_max_age:
        reasons.append(f"AGE_OUT_OF_RANGE: age {age} outside {product_min_age}-{product_max_age}")
    if term_end <= term_start:
        reasons.append("TERM_INVALID: end must be after start")
    elif term_days(term_start, term_end) > rs.max_term_days:
        reasons.append(f"TERM_TOO_LONG: max {rs.max_term_days} days")
    if term_start < today:
        reasons.append("START_IN_PAST: coverage cannot start before today")
    if (term_start - today).days > rs.max_future_start_days:
        reasons.append(f"START_TOO_FAR: max {rs.max_future_start_days} days ahead")
    if reasons:
        return {"status": "ineligible", "reasons": reasons}
    if requires_underwriting:
        refer.append("PRODUCT_REQUIRES_UNDERWRITING")
    if prior_claims > rs.max_prior_claims_auto:
        refer.append(f"PRIOR_CLAIMS_ABOVE_{rs.max_prior_claims_auto}")
    if risk_class == "elevated":
        refer.append("ELEVATED_RISK_CLASS")
    if refer:
        return {"status": "referred", "reasons": refer}
    return {"status": "eligible", "reasons": []}


def calculate_premium(rs, *, base_premium, coverages, age, region, prior_claims, term_start, term_end):
    cov_lines, cov_total = [], D("0")
    for c in coverages:
        gross = c["limit"] * c["rate"]
        disc_pct = min(rs.deductible_discount_cap, (c["deductible"] / c["limit"]) * rs.deductible_discount_k)
        disc = gross * disc_pct
        net = gross - disc
        cov_total += net
        cov_lines.append(
            {
                "code": c["code"],
                "limit": q(c["limit"]),
                "deductible": q(c["deductible"]),
                "gross": q(gross),
                "deductible_discount": q(disc),
                "net": q(net),
            }
        )
    subtotal = base_premium + cov_total
    af = age_factor(rs, age)
    rf = rs.region_factors.get(region.upper(), rs.default_region_factor)
    cf = D("1") + min(rs.claim_loading_cap, rs.claim_loading_per_claim * prior_claims)
    days = term_days(term_start, term_end)
    proration = D(days) / D(365)
    annual = subtotal * af * rf * cf
    total = max(rs.min_premium, q(annual * proration))
    return {
        "currency": "USD",
        "premium": total,
        "annual_premium": q(annual),
        "term_days": days,
        "factors": {"age": af, "region": rf, "claims_loading": cf, "proration": proration.quantize(D("0.000001"))},
        "base_premium": q(base_premium),
        "coverage_lines": cov_lines,
    }


def calculate_claim(
    *, limit, deductible, amount_claimed, previously_paid, effective, expiration, loss_date, cause_code, excluded_causes, policy_status
):
    """Half-open coverage window [effective, expiration). Payable = min(claimed - deductible, remaining limit)."""
    reasons = []
    if policy_status != "active":
        reasons.append(f"POLICY_NOT_ACTIVE:{policy_status}")
    if loss_date < effective:
        reasons.append("LOSS_BEFORE_EFFECTIVE_DATE")
    if loss_date >= expiration:
        reasons.append("LOSS_AFTER_EXPIRATION")
    if cause_code in excluded_causes:
        reasons.append(f"EXCLUDED_CAUSE:{cause_code}")
    remaining = max(D("0"), limit - previously_paid)
    if remaining == 0:
        reasons.append("LIMIT_EXHAUSTED")
    after_ded = max(D("0"), amount_claimed - deductible)
    payable = q(min(after_ded, remaining)) if not reasons else D("0.00")
    return {
        "eligible": not reasons,
        "reasons": reasons,
        "payable": payable,
        "applied_deductible": q(min(deductible, amount_claimed)),
        "remaining_limit": q(remaining),
        "capped_by_limit": after_ded > remaining,
    }
