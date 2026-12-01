import logging
import time
import uuid
from datetime import UTC, date, datetime
from decimal import Decimal as D
from typing import Literal

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, model_validator

from . import engine, rules

log = logging.getLogger("premium")
app = FastAPI(
    title="InsureCore Premium & Eligibility Service",
    version="1.0.0",
    description="Stateless, Decimal-based rating and eligibility. Synthetic data only; informational calculations.",
)


class Coverage(BaseModel):
    code: str = Field(min_length=1, max_length=40)
    limit: D = Field(gt=0, max_digits=14, decimal_places=2)
    deductible: D = Field(ge=0, max_digits=14, decimal_places=2)
    rate: D = Field(gt=0, max_digits=8, decimal_places=5)

    @model_validator(mode="after")
    def _ded(self):
        if self.deductible >= self.limit:
            raise ValueError("deductible must be less than limit")
        return self


class Applicant(BaseModel):
    date_of_birth: date
    region: str = Field(min_length=2, max_length=20)
    prior_claims: int = Field(ge=0, le=50, default=0)
    risk_class: Literal["standard", "elevated"] = "standard"


class QuoteRequest(BaseModel):
    rule_version: str | None = None
    evaluation_date: date | None = None
    product_min_age: int = 18
    product_max_age: int = 75
    requires_underwriting: bool = False
    base_premium: D = Field(ge=0, max_digits=14, decimal_places=2)
    coverages: list[Coverage] = Field(min_length=1, max_length=20)
    applicant: Applicant
    term_start: date
    term_end: date


class ClaimCalcRequest(BaseModel):
    rule_version: str
    limit: D = Field(gt=0, max_digits=14, decimal_places=2)
    deductible: D = Field(ge=0, max_digits=14, decimal_places=2)
    amount_claimed: D = Field(gt=0, max_digits=14, decimal_places=2)
    previously_paid: D = Field(ge=0, max_digits=14, decimal_places=2, default=D("0"))
    effective_date: date
    expiration_date: date
    loss_date: date
    cause_code: str = Field(min_length=1, max_length=40)
    excluded_causes: list[str] = []
    policy_status: Literal["active", "expired", "cancelled"] = "active"


def business_today() -> date:
    """The business date is the UTC date, everywhere (browser, API, DB session, this service).
    INC-6: using the server's local date made valid quotes 'start in the past' for part of every day on non-UTC hosts."""
    return datetime.now(UTC).date()


def _rs(version):
    try:
        return rules.get(version)
    except KeyError:
        raise HTTPException(422, f"unknown rule_version '{version}'") from None


def money_json(o):
    if isinstance(o, D):
        return str(o)
    if isinstance(o, dict):
        return {k: money_json(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [money_json(v) for v in o]
    return o


@app.middleware("http")
async def req_id(request: Request, call_next):
    rid = request.headers.get("x-request-id") or str(uuid.uuid4())
    t = time.perf_counter()
    resp = await call_next(request)
    resp.headers["x-request-id"] = rid
    log.info(
        '{"msg":"request","rid":"%s","path":"%s","status":%d,"ms":%.1f}',
        rid,
        request.url.path,
        resp.status_code,
        (time.perf_counter() - t) * 1000,
    )
    return resp


@app.exception_handler(Exception)
async def unhandled(request, exc):
    log.exception("unhandled")
    return JSONResponse({"error": {"code": "INTERNAL", "message": "Internal error"}}, status_code=500)


@app.get("/health")
def health():
    return {"status": "ok", "service": "premium-service"}


@app.get("/ready")
def ready():
    return {"status": "ready", "rule_versions": list(rules.RULES)}


@app.get("/v1/rules")
def list_rules():
    return [
        {"version": r.version, "effective_from": r.effective_from, "notes": r.notes, "current": r.version == rules.CURRENT}
        for r in rules.RULES.values()
    ]


@app.get("/v1/rules/{version}")
def get_rule(version: str):
    r = _rs(version)
    return money_json(
        {
            "version": r.version,
            "effective_from": r.effective_from,
            "age_bands": r.age_bands,
            "region_factors": r.region_factors,
            "claim_loading_per_claim": r.claim_loading_per_claim,
            "claim_loading_cap": r.claim_loading_cap,
            "deductible_discount_k": r.deductible_discount_k,
            "deductible_discount_cap": r.deductible_discount_cap,
            "min_premium": r.min_premium,
            "max_term_days": r.max_term_days,
            "max_future_start_days": r.max_future_start_days,
            "max_prior_claims_auto": r.max_prior_claims_auto,
        }
    )


@app.post("/v1/quote")
def quote(req: QuoteRequest):
    version = req.rule_version or rules.CURRENT
    rs = _rs(version)
    today = req.evaluation_date or business_today()
    age = engine.age_on(req.applicant.date_of_birth, req.term_start)
    elig = engine.evaluate_eligibility(
        rs,
        age=age,
        product_min_age=req.product_min_age,
        product_max_age=req.product_max_age,
        requires_underwriting=req.requires_underwriting,
        term_start=req.term_start,
        term_end=req.term_end,
        today=today,
        prior_claims=req.applicant.prior_claims,
        risk_class=req.applicant.risk_class,
    )
    if elig["status"] == "ineligible":
        return {"rule_version": version, "eligibility": elig, "premium": None}
    prem = engine.calculate_premium(
        rs,
        base_premium=req.base_premium,
        coverages=[c.model_dump() for c in req.coverages],
        age=age,
        region=req.applicant.region,
        prior_claims=req.applicant.prior_claims,
        term_start=req.term_start,
        term_end=req.term_end,
    )
    return money_json({"rule_version": version, "eligibility": elig, "premium": prem, "applicant_age": age})


@app.post("/v1/claims/calculate")
def claim_calc(req: ClaimCalcRequest):
    _rs(req.rule_version)  # the rule version stored on the policy governs the calculation
    res = engine.calculate_claim(
        limit=req.limit,
        deductible=req.deductible,
        amount_claimed=req.amount_claimed,
        previously_paid=req.previously_paid,
        effective=req.effective_date,
        expiration=req.expiration_date,
        loss_date=req.loss_date,
        cause_code=req.cause_code,
        excluded_causes=set(req.excluded_causes),
        policy_status=req.policy_status,
    )
    return money_json({"rule_version": req.rule_version, **res})
