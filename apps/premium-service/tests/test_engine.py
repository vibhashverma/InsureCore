from datetime import UTC
from decimal import Decimal as D

import pytest
from app import engine, rules
from app.main import app
from fastapi.testclient import TestClient

c = TestClient(app)
COV = [{"code": "COLL", "limit": "50000.00", "deductible": "500.00", "rate": "0.02000"}]


def body(**kw):
    b = {
        "rule_version": "2026.1",
        "evaluation_date": "2026-06-01",
        "base_premium": "200.00",
        "coverages": COV,
        "applicant": {"date_of_birth": "1990-05-05", "region": "north", "prior_claims": 0},
        "term_start": "2026-06-10",
        "term_end": "2027-06-10",
    }
    b.update(kw)
    return b


def test_known_premium_exact_decimal():
    r = c.post("/v1/quote", json=body()).json()
    # gross 1000, disc 1000*(500/50000*0.6=0.006)=6 -> 994; subtotal 1194; all factors 1.00; 365 days
    assert r["eligibility"]["status"] == "eligible"
    assert r["premium"]["premium"] == "1194.00"
    assert r["premium"]["coverage_lines"][0]["deductible_discount"] == "6.00"


def test_rule_versions_differ_and_are_pinned():
    ap = {"date_of_birth": "1990-05-05", "region": "coastal"}
    a = c.post("/v1/quote", json=body(rule_version="2025.1", applicant=ap)).json()
    b = c.post("/v1/quote", json=body(rule_version="2026.1", applicant=ap)).json()
    assert a["premium"]["premium"] != b["premium"]["premium"]
    assert a["rule_version"] == "2025.1"


def test_unknown_rule_version_422():
    assert c.post("/v1/quote", json=body(rule_version="1999.9")).status_code == 422


def test_penny_rounding_is_half_up_decimal():
    assert engine.q(D("0.125")) == D("0.13") and engine.q(D("0.124")) == D("0.12")


@pytest.mark.parametrize(
    "dob,status", [("2008-06-11", "ineligible"), ("2008-06-10", "eligible"), ("1950-06-10", "ineligible"), ("1950-06-11", "eligible")]
)
def test_age_boundary_on_term_start(dob, status):
    r = c.post("/v1/quote", json=body(applicant={"date_of_birth": dob, "region": "north"})).json()
    assert r["eligibility"]["status"] == status  # 18th birthday ON term_start is eligible


def test_start_in_past_and_too_far():
    r = c.post("/v1/quote", json=body(term_start="2026-05-31", term_end="2027-05-31")).json()
    assert r["eligibility"]["status"] == "ineligible"
    r = c.post("/v1/quote", json=body(term_start="2026-08-01", term_end="2027-08-01")).json()
    assert any("START_TOO_FAR" in x for x in r["eligibility"]["reasons"])
    r = c.post("/v1/quote", json=body(term_start="2026-07-31", term_end="2027-07-31")).json()
    assert r["eligibility"]["status"] == "eligible"


def test_referral_rules():
    r = c.post("/v1/quote", json=body(applicant={"date_of_birth": "1990-01-01", "region": "north", "prior_claims": 3})).json()
    assert r["eligibility"]["status"] == "referred" and r["premium"] is not None
    assert c.post("/v1/quote", json=body(requires_underwriting=True)).json()["eligibility"]["status"] == "referred"


def test_min_premium_applies():
    r = c.post(
        "/v1/quote",
        json=body(
            base_premium="0.00", term_end="2026-06-11", coverages=[{"code": "X", "limit": "1000.00", "deductible": "0", "rate": "0.00100"}]
        ),
    ).json()
    assert r["premium"]["premium"] == "30.00"


def test_validation_errors():
    assert c.post("/v1/quote", json=body(coverages=[])).status_code == 422
    bad = [{"code": "C", "limit": "100", "deductible": "100", "rate": "0.01"}]
    assert c.post("/v1/quote", json=body(coverages=bad)).status_code == 422


CL = dict(
    rule_version="2026.1",
    limit="10000.00",
    deductible="250.00",
    amount_claimed="3000.00",
    effective_date="2026-01-01",
    expiration_date="2027-01-01",
    loss_date="2026-06-01",
    cause_code="COLLISION",
)


def test_claim_payable_and_limit_cap():
    r = c.post("/v1/claims/calculate", json=CL).json()
    assert r["eligible"] and r["payable"] == "2750.00"
    r = c.post("/v1/claims/calculate", json={**CL, "amount_claimed": "20000.00"}).json()
    assert r["payable"] == "10000.00" and r["capped_by_limit"]
    assert c.post("/v1/claims/calculate", json={**CL, "previously_paid": "9000.00"}).json()["payable"] == "1000.00"


@pytest.mark.parametrize("loss,ok", [("2025-12-31", False), ("2026-01-01", True), ("2026-12-31", True), ("2027-01-01", False)])
def test_policy_expiry_boundary(loss, ok):
    assert c.post("/v1/claims/calculate", json={**CL, "loss_date": loss}).json()["eligible"] is ok


def test_exclusion_and_inactive_policy():
    r = c.post("/v1/claims/calculate", json={**CL, "excluded_causes": ["COLLISION"]}).json()
    assert not r["eligible"] and r["payable"] == "0.00"
    assert not c.post("/v1/claims/calculate", json={**CL, "policy_status": "cancelled"}).json()["eligible"]


def test_health_and_rules():
    assert c.get("/health").json()["status"] == "ok"
    assert {r["version"] for r in c.get("/v1/rules").json()} == set(rules.RULES)
    assert c.get("/v1/rules/nope").status_code == 422


def test_business_date_is_utc_not_server_local():
    """INC-6 regression: 'today' must be the UTC date so it agrees with the browser, API and DB session."""
    from datetime import datetime

    from app.main import business_today

    assert business_today() == datetime.now(UTC).date()
    today = business_today().isoformat()
    from datetime import timedelta

    end = (business_today() + timedelta(days=365)).isoformat()
    r = c.post("/v1/quote", json=body(evaluation_date=None, term_start=today, term_end=end)).json()
    assert r["eligibility"]["status"] == "eligible", r  # starting 'today' (UTC) is never 'in the past'
