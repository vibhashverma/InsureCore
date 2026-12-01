# INC-5 — Failed claim workflow: money moved at the provider, claim stuck in `Payment Pending` (real defect)

**Severity:** critical (customer paid, our records say unpaid → risk of a second manual payout). **Found by:** walking the timeout path of the payout flow to its end.

## Reproduce (failing tests before the fix)
```
× INC-5 … webhook for an attempt that never got a provider_ref is still matched by idempotency key
  → expected 'unknown_reference' to be 'applied'
× INC-5 … sync-provider also recovers an un-acked attempt (no webhook at all)
  → expected { synced: false, … } to match { synced: true, result: 'applied' }
```
Sequence: `POST /settlements/:id/pay` → provider **creates** the payment but the ack times out → our attempt stays `initiated` with **no `provider_ref`** (correctly not retried with a new key) → provider later sends `payment.succeeded` for `sbx_…` → we look up by `provider_ref` → *unknown reference* → acknowledged and ignored → claim stuck forever; finance may be tempted to pay again.

## Inspect
```sql
SELECT status, provider_ref, idempotency_key FROM payment_attempts WHERE settlement_id='…';  -- initiated | NULL | pay-…
SELECT ref, status FROM sandbox_payments WHERE idempotency_key='pay-…';                       -- sbx_… | succeeded  (provider DID process it)
SELECT result FROM webhook_events WHERE event_id='evt_…';                                      -- processed, unknown_reference
```
API log: `webhook for unknown provider_ref`; `reconcile_payments` job logs `stale payment attempt needs sync`.

## Root cause
The webhook handler's only correlation key was the provider's reference, which is unknown to us exactly when the creation ack is lost. Our own idempotency key (the one correlation we always have) was not used, and `sync-provider` also required `provider_ref`.

## Fix
* Webhook payload carries `data.idempotency_key`; lookup is `provider_ref = $1 OR idempotency_key = $2`; the attempt **adopts** the provider reference.
* `sync-provider` queries the provider **by our idempotency key** (`getByIdempotencyKey`, read-only) when `provider_ref` is missing, then applies the same idempotent event processing.
* Amount mismatch still rejected; duplicate events still ignored; unknown *keys* are still acknowledged as `unknown_reference` and logged.

## Regression tests
`incidents.test.ts › INC-5` (webhook path and sync path ⇒ claim reaches `Reconciliation Pending`, `provider_ref` adopted, exactly one successful attempt). Capstone suite re-run green (timeout retry, duplicate callback, failed settlement, lost webhook).

## Prevention
Correlate external events with **our** identifiers (idempotency key) not only theirs; every in-flight state has an owner-visible recovery path (`sync-provider`, stale-attempt job, admin integrity endpoint).

## Recovery runbook
1. Finance opens the settlement → **Sync provider status** (or `POST /settlements/:id/sync-provider`).
2. If the provider has no record → retry **Pay** with the *same* Idempotency-Key (safe).
3. If provider shows `succeeded` but sync cannot apply (amount mismatch) → do **not** pay again; escalate; reconcile manually and audit.
