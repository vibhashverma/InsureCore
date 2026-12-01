import time
from datetime import date
from decimal import Decimal as D

from app import engine, rules


def test_correctness_and_perf_benchmark():
    rs = rules.get("2026.1")
    cov = [{"code": "A", "limit": D("50000.00"), "deductible": D("500.00"), "rate": D("0.02")}]
    kw = dict(
        base_premium=D("200.00"),
        coverages=cov,
        age=35,
        region="north",
        prior_claims=1,
        term_start=date(2026, 6, 10),
        term_end=date(2027, 6, 10),
    )
    first = engine.calculate_premium(rs, **kw)["premium"]
    n = 20000
    t = time.perf_counter()
    for _ in range(n):
        out = engine.calculate_premium(rs, **kw)["premium"]
    dt = time.perf_counter() - t
    assert out == first == D("1265.64")  # deterministic: (200+994)*1.06
    print(f"BENCHMARK premium_calc n={n} total={dt:.3f}s per_call={dt / n * 1e6:.1f}us")
    assert dt / n < 0.001  # < 1 ms per calculation
