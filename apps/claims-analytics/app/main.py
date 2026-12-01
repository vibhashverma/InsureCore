import logging
import random
import time
import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal as D
from typing import Literal

from fastapi import FastAPI, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from .analytics import analyze

log = logging.getLogger("analytics")
app = FastAPI(
    title="InsureCore Claims Analytics",
    version="1.0.0",
    description="Informational claims analytics on SYNTHETIC data. Never makes claim or underwriting decisions.",
)


class ClaimFact(BaseModel):
    claim_ref: str = Field(min_length=1, max_length=64)
    product: str = Field(min_length=1, max_length=40)
    region: str = Field(min_length=1, max_length=20)
    cause: str = Field(min_length=1, max_length=40)
    amount_claimed: D = Field(gt=0, max_digits=14, decimal_places=2)
    approved_amount: D | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    status: str = Field(min_length=1, max_length=40)
    decision: Literal["approved", "rejected"] | None = None
    submitted_at: datetime
    updated_at: datetime
    decided_at: datetime | None = None
    paid_at: datetime | None = None


class AnalyzeRequest(BaseModel):
    claims: list[ClaimFact] = Field(max_length=20000)
    anomaly_threshold: float = Field(default=3.5, gt=0, le=20)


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
    return {"status": "ok", "service": "claims-analytics"}


@app.get("/ready")
def ready():
    return {"status": "ready"}


@app.post("/v1/analyze")
def post_analyze(req: AnalyzeRequest):
    return analyze(req.claims, anomaly_threshold=req.anomaly_threshold)


PRODUCTS = {
    "AUTO-STD": (D("3500"), D("900")),
    "HOME-PLUS": (D("12000"), D("4000")),
    "TRAVEL-LITE": (D("900"), D("300")),
    "HEALTH-BASIC": (D("8000"), D("2500")),
}
REGIONS = ["NORTH", "SOUTH", "EAST", "WEST", "COASTAL"]
CAUSES = {
    "AUTO-STD": ["COLLISION", "THEFT", "FIRE"],
    "HOME-PLUS": ["FIRE", "WATER_DAMAGE", "BURGLARY"],
    "TRAVEL-LITE": ["TRIP_CANCEL", "BAGGAGE_LOSS"],
    "HEALTH-BASIC": ["HOSPITALIZATION"],
}


def synthetic_claims(n: int, seed: int):
    rnd = random.Random(seed)
    base = datetime(2026, 1, 1, tzinfo=UTC)
    out = []
    for i in range(n):
        prod = rnd.choice(list(PRODUCTS))
        mean, sd = PRODUCTS[prod]
        amt = max(D("50"), D(str(round(rnd.gauss(float(mean), float(sd)), 2))))
        if rnd.random() < 0.01:
            amt = amt * 8  # planted outliers so indicators have something to find
        sub = base + timedelta(hours=rnd.randint(0, 24 * 330))
        decided = sub + timedelta(hours=rnd.randint(4, 240)) if rnd.random() < 0.8 else None
        decision = ("approved" if rnd.random() < 0.7 else "rejected") if decided else None
        paid = decided + timedelta(hours=rnd.randint(2, 96)) if decision == "approved" and rnd.random() < 0.85 else None
        status = (
            "Closed"
            if paid
            else (
                "Rejected"
                if decision == "rejected"
                else ("Settlement Pending" if decision else rnd.choice(["Pending Assignment", "Under Review", "Awaiting Evidence"]))
            )
        )
        out.append(
            ClaimFact(
                claim_ref=f"syn-{seed}-{i}",
                product=prod,
                region=rnd.choice(REGIONS),
                cause=rnd.choice(CAUSES[prod]),
                amount_claimed=amt.quantize(D("0.01")),
                approved_amount=(amt * D("0.9")).quantize(D("0.01")) if decision == "approved" else None,
                status=status,
                decision=decision,
                submitted_at=sub,
                updated_at=paid or decided or sub,
                decided_at=decided,
                paid_at=paid,
            )
        )
    return out


@app.get("/v1/synthetic")
def synthetic(n: int = Query(500, ge=1, le=20000), seed: int = Query(42)):
    """Deterministic synthetic dataset + its analysis (demo / benchmark)."""
    claims = synthetic_claims(n, seed)
    return {"synthetic": True, "analysis": analyze(claims, now=datetime(2026, 12, 1, tzinfo=UTC))}
