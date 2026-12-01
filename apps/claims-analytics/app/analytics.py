"""Claims analytics: volumes, processing times, bottlenecks, anomaly indicators, risk report.
INFORMATIONAL ONLY. Nothing here approves, rejects, prices or underwrites anything. Synthetic data only.
Money is summed with Decimal; z-scores use floats because they are dimensionless indicators, not money."""

import statistics
from collections import Counter, defaultdict
from datetime import UTC, datetime
from decimal import Decimal as D

OPEN_STATES = {
    "Submitted",
    "Incomplete",
    "Pending Assignment",
    "Assigned",
    "Under Review",
    "Awaiting Evidence",
    "Assessment Pending",
    "Assessment Complete",
    "Appeal Submitted",
    "Appeal Under Review",
    "Settlement Pending",
    "Settlement Approved",
    "Payment Pending",
    "Payment Failed",
    "Reconciliation Pending",
}

DISCLAIMER = (
    "Informational indicators computed from synthetic data. They are NOT decisions: no claim, policy or "
    "underwriting outcome is changed by this service. Human review is required."
)


def _hours(a, b):
    if a is None or b is None:
        return None
    h = (b - a).total_seconds() / 3600
    return h if h >= 0 else None


def _pct(sorted_vals, p):
    if not sorted_vals:
        return None
    k = (len(sorted_vals) - 1) * p
    f = int(k)
    c = min(f + 1, len(sorted_vals) - 1)
    return sorted_vals[f] + (sorted_vals[c] - sorted_vals[f]) * (k - f)


def _stats(vals):
    vals = sorted(vals)
    if not vals:
        return {"count": 0, "mean_hours": None, "median_hours": None, "p90_hours": None}
    return {
        "count": len(vals),
        "mean_hours": round(statistics.fmean(vals), 2),
        "median_hours": round(statistics.median(vals), 2),
        "p90_hours": round(_pct(vals, 0.9), 2),
    }


def modified_z_scores(values):
    """Robust (median/MAD) z-score; resistant to the outliers it is trying to find."""
    if len(values) < 5:
        return [0.0] * len(values)
    med = statistics.median(values)
    mad = statistics.median([abs(v - med) for v in values])
    if mad == 0:
        return [0.0] * len(values)
    return [0.6745 * (v - med) / mad for v in values]


def analyze(claims, now=None, anomaly_threshold=3.5):
    now = now or datetime.now(UTC)
    n = len(claims)
    by_status = Counter(c.status for c in claims)
    by_product = Counter(c.product for c in claims)
    by_region = Counter(c.region for c in claims)
    by_cause = Counter(c.cause for c in claims)
    by_month = Counter(c.submitted_at.strftime("%Y-%m") for c in claims)

    total_claimed = sum((c.amount_claimed for c in claims), D("0"))
    total_approved = sum((c.approved_amount for c in claims if c.approved_amount is not None), D("0"))

    t_decide = [h for c in claims if (h := _hours(c.submitted_at, c.decided_at)) is not None]
    t_pay = [h for c in claims if (h := _hours(c.decided_at, c.paid_at)) is not None]
    t_total = [h for c in claims if (h := _hours(c.submitted_at, c.paid_at)) is not None]

    # bottlenecks: where do OPEN claims sit, and for how long (age since last update)
    ages = defaultdict(list)
    for c in claims:
        if c.status in OPEN_STATES:
            ages[c.status].append(max(0.0, (now - c.updated_at).total_seconds() / 3600))
    bottlenecks = sorted(
        [
            {"state": s, "open_claims": len(v), "mean_age_hours": round(statistics.fmean(v), 2), "max_age_hours": round(max(v), 2)}
            for s, v in ages.items()
        ],
        key=lambda x: (-x["open_claims"], -x["mean_age_hours"]),
    )

    # anomaly indicators per product on claimed amount
    anomalies = []
    groups = defaultdict(list)
    for c in claims:
        groups[c.product].append(c)
    for product, rows in groups.items():
        zs = modified_z_scores([float(r.amount_claimed) for r in rows])
        for r, z in zip(rows, zs, strict=True):
            if abs(z) >= anomaly_threshold:
                anomalies.append(
                    {
                        "claim_ref": r.claim_ref,
                        "product": product,
                        "indicator": "AMOUNT_OUTLIER",
                        "score": round(z, 2),
                        "amount_claimed": str(r.amount_claimed),
                        "note": "Unusually high/low for this product. Prompt for human review only.",
                    }
                )
    for c in claims:
        h = _hours(c.submitted_at, c.decided_at)
        if h is not None and h < 0.01 and c.decision == "approved":
            anomalies.append(
                {
                    "claim_ref": c.claim_ref,
                    "product": c.product,
                    "indicator": "INSTANT_APPROVAL",
                    "score": None,
                    "amount_claimed": str(c.amount_claimed),
                    "note": "Approved almost immediately; check workflow.",
                }
            )
    anomalies.sort(key=lambda a: -(abs(a["score"]) if a["score"] is not None else 99))

    # risk report per product (portfolio view, not an individual assessment)
    risk = []
    for product, rows in sorted(groups.items()):
        decided = [r for r in rows if r.decision]
        approved = [r for r in decided if r.decision == "approved"]
        claimed = sum((r.amount_claimed for r in rows), D("0"))
        paid = sum((r.approved_amount for r in approved if r.approved_amount is not None), D("0"))
        flagged = sum(1 for a in anomalies if a["product"] == product)
        risk.append(
            {
                "product": product,
                "claims": len(rows),
                "approval_rate": round(len(approved) / len(decided), 3) if decided else None,
                "avg_claim_amount": str((claimed / len(rows)).quantize(D("0.01"))),
                "total_claimed": str(claimed),
                "total_approved": str(paid),
                "approved_to_claimed_ratio": str((paid / claimed).quantize(D("0.0001"))) if claimed else None,
                "anomaly_share": round(flagged / len(rows), 3),
            }
        )

    return {
        "informational": True,
        "automated_decisions": False,
        "disclaimer": DISCLAIMER,
        "totals": {"claims": n, "total_claimed": str(total_claimed), "total_approved": str(total_approved)},
        "volumes": {
            "by_status": dict(by_status),
            "by_product": dict(by_product),
            "by_region": dict(by_region),
            "by_cause": dict(by_cause),
            "by_month": dict(sorted(by_month.items())),
        },
        "processing_times": {
            "submit_to_decision": _stats(t_decide),
            "decision_to_payment": _stats(t_pay),
            "submit_to_payment": _stats(t_total),
        },
        "bottlenecks": bottlenecks,
        "anomaly_indicators": anomalies[:50],
        "risk_report": risk,
    }
