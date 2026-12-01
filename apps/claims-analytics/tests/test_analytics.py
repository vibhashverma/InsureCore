import time
from datetime import UTC, datetime, timedelta
from decimal import Decimal as D

from app.analytics import analyze, modified_z_scores
from app.main import app, synthetic_claims
from fastapi.testclient import TestClient

c = TestClient(app)
T0 = datetime(2026, 3, 1, 9, 0, tzinfo=UTC)


def fact(i, **kw):
    d = dict(
        claim_ref=f"r{i}",
        product="AUTO-STD",
        region="NORTH",
        cause="COLLISION",
        amount_claimed="1000.00",
        approved_amount=None,
        status="Under Review",
        decision=None,
        submitted_at=T0.isoformat(),
        updated_at=T0.isoformat(),
        decided_at=None,
        paid_at=None,
    )
    d.update(kw)
    return d


def test_volumes_totals_and_processing_times_are_exact():
    rows = [
        fact(
            1,
            status="Closed",
            decision="approved",
            approved_amount="900.00",
            decided_at=(T0 + timedelta(hours=10)).isoformat(),
            paid_at=(T0 + timedelta(hours=34)).isoformat(),
        ),
        fact(
            2,
            status="Rejected",
            decision="rejected",
            decided_at=(T0 + timedelta(hours=20)).isoformat(),
            region="SOUTH",
            amount_claimed="500.50",
        ),
        fact(3, region="SOUTH", product="HOME-PLUS", cause="FIRE", amount_claimed="2000.25"),
    ]
    r = c.post("/v1/analyze", json={"claims": rows}).json()
    assert r["totals"] == {"claims": 3, "total_claimed": "3500.75", "total_approved": "900.00"}
    assert r["volumes"]["by_status"] == {"Closed": 1, "Rejected": 1, "Under Review": 1}
    assert r["volumes"]["by_region"] == {"NORTH": 1, "SOUTH": 2}
    assert r["volumes"]["by_month"] == {"2026-03": 3}
    assert r["processing_times"]["submit_to_decision"]["median_hours"] == 15.0  # (10, 20)
    assert r["processing_times"]["decision_to_payment"]["mean_hours"] == 24.0
    assert r["processing_times"]["submit_to_payment"]["count"] == 1


def test_informational_only_no_decisions():
    r = c.post("/v1/analyze", json={"claims": [fact(1)]}).json()
    assert r["informational"] is True and r["automated_decisions"] is False and "NOT decisions" in r["disclaimer"]
    # the output never contains an approve/reject instruction field
    assert "recommendation" not in str(r).lower()


def test_outlier_detected_and_flagged_for_human_review():
    rows = [fact(i, amount_claimed=str(1000 + i)) for i in range(20)] + [fact(99, amount_claimed="90000.00")]
    r = c.post("/v1/analyze", json={"claims": rows}).json()
    flagged = [a for a in r["anomaly_indicators"] if a["indicator"] == "AMOUNT_OUTLIER"]
    assert [a["claim_ref"] for a in flagged] == ["r99"]
    assert "human review" in flagged[0]["note"]


def test_bottlenecks_rank_open_states_by_volume():
    now = datetime.now(UTC)
    rows = [fact(i, status="Awaiting Evidence", updated_at=(now - timedelta(hours=48)).isoformat()) for i in range(3)] + [
        fact(10, status="Assigned", updated_at=(now - timedelta(hours=1)).isoformat())
    ]
    r = c.post("/v1/analyze", json={"claims": rows}).json()
    assert r["bottlenecks"][0]["state"] == "Awaiting Evidence" and r["bottlenecks"][0]["open_claims"] == 3
    assert 47 < r["bottlenecks"][0]["mean_age_hours"] < 49


def test_risk_report_per_product():
    rows = [
        fact(1, decision="approved", approved_amount="800.00", status="Closed", decided_at=(T0 + timedelta(hours=5)).isoformat()),
        fact(2, decision="rejected", status="Rejected", decided_at=(T0 + timedelta(hours=5)).isoformat()),
    ]
    r = c.post("/v1/analyze", json={"claims": rows}).json()["risk_report"][0]
    assert r["approval_rate"] == 0.5 and r["total_claimed"] == "2000.00" and r["approved_to_claimed_ratio"] == "0.4000"


def test_empty_input_is_valid():
    r = c.post("/v1/analyze", json={"claims": []}).json()
    assert r["totals"]["claims"] == 0 and r["processing_times"]["submit_to_decision"]["count"] == 0


def test_validation_rejects_bad_input():
    assert c.post("/v1/analyze", json={"claims": [fact(1, amount_claimed="-5")]}).status_code == 422
    assert c.post("/v1/analyze", json={"claims": [fact(1, decision="maybe")]}).status_code == 422
    assert c.post("/v1/analyze", json={"claims": [{"claim_ref": "x"}]}).status_code == 422
    assert c.post("/v1/analyze", json={"nope": 1}).status_code == 422
    assert c.post("/v1/analyze", json={"claims": [], "anomaly_threshold": 0}).status_code == 422
    assert c.get("/v1/synthetic?n=0").status_code == 422


def test_negative_durations_are_ignored_not_crashed():
    r = c.post("/v1/analyze", json={"claims": [fact(1, decision="approved", decided_at=(T0 - timedelta(hours=3)).isoformat())]}).json()
    assert r["processing_times"]["submit_to_decision"]["count"] == 0


def test_mad_zscore_edge_cases():
    assert modified_z_scores([1, 2]) == [0.0, 0.0]
    assert modified_z_scores([5] * 10) == [0.0] * 10


def test_synthetic_is_deterministic_and_benchmarked():
    a = c.get("/v1/synthetic?n=300&seed=7").json()["analysis"]
    b = c.get("/v1/synthetic?n=300&seed=7").json()["analysis"]
    assert a == b and a["totals"]["claims"] == 300
    claims = synthetic_claims(10000, 1)
    t = time.perf_counter()
    out = analyze(claims)
    dt = time.perf_counter() - t
    print(f"BENCHMARK analyze n=10000 total={dt:.3f}s anomalies={len(out['anomaly_indicators'])}")
    assert dt < 2.0
    assert out["totals"]["claims"] == 10000 and D(out["totals"]["total_claimed"]) > 0
    assert len(out["anomaly_indicators"]) > 0  # planted outliers found


def test_health():
    assert c.get("/health").json()["status"] == "ok"
