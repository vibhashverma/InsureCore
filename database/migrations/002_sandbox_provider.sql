-- SANDBOX ONLY: simulates the EXTERNAL payment provider's own ledger (not InsureCore business data).
-- In a real integration this table does not exist; the provider holds this state.
CREATE TABLE sandbox_payments (
  ref TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  amount NUMERIC(14,2) NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','succeeded','failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
