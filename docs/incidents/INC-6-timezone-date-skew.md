# INC-6 — "Start date is in the past" for valid quotes (timezone date skew) — real defect, found while recording the demo

**Severity:** medium (customers blocked from buying for part of every day; could also mis-evaluate policy/claim date boundaries). **Found by:** the demo recording failed at the estimate step shortly after local midnight.

## Reproduce (real, saved before the fix)
`evidence/assessment-15-incidents/INC-6-timezone-before-fix.txt`:
```
Machine local date: 2026-12-02   UTC date: 2026-12-01      (UTC+5:30)
POST /v1/quote  term_start = <UTC date>  →  {"status":"ineligible","reasons":["START_IN_PAST: coverage cannot start before today"]}
DB session: {"d":"2026-12-02","tz":"Asia/Calcutta","utc":"2026-12-01"}
```
Between 00:00 and 05:30 IST the **browser** proposed the UTC date (default "cover starts on"), but the **Python service** compared it with `date.today()` (host-local date) and PostgreSQL's `current_date` used the server's `Asia/Calcutta` zone. The same defect class also affects expiry boundaries, "loss date in the future", and quote issue ("term already started").

## Root cause
No single definition of "today". Three components used three clocks/time zones; automated tests all passed because they ran in the daytime when the dates coincide.

## Fix
Business date = **UTC date** everywhere:
* `premium-service`: `business_today()` (`datetime.now(timezone.utc).date()`).
* API: every PostgreSQL session starts with `-c timezone=UTC` (`db.ts`), so `current_date`/`now()::date` are UTC dates.
* Web: already computed defaults with `toISOString()` (UTC).

## Regression tests
`test_business_date_is_utc_not_server_local` (pytest) and `incidents.test.ts › INC-6` ×2 (session TZ is UTC and `current_date` equals the UTC date; a quote starting on the UTC date is accepted by the real engine).

## Prevention / trade-off
One documented business clock (DECISIONS D-18). Trade-off: a customer in UTC+5:30 sees "today" roll over at 05:30 local time. A per-tenant `BUSINESS_TZ` setting would remove that; not implemented. Lesson: run date-boundary tests at several simulated times of day (not done systematically yet — TODO).

## Recovery
No data repair needed (the bug rejected requests; it never stored wrong dates). If rows were created with a skewed date, find policies whose `effective_date` is after `created_at::date` by a day and review.
