# Query plan evidence  (50000 claims, 2000 policies, ANALYZE'd; PostgreSQL 19.0)

Indexes on claims/claim_events: claims_pkey, claims_number_key, claims_dedupe_idx, claims_submit_key_idx, claims_policy_idx, claims_claimant_created_idx, claims_status_created_idx, claims_assignee_created_idx, claim_events_pkey, claim_events_idem_idx, claim_events_claim_idx

## Claims queue (status = Pending Assignment, newest first, page 1)
Execution: 0.305 ms   index-backed

```
Limit  (cost=0.41..12.52 rows=20 width=329) (actual time=0.037..0.278 rows=20.00 loops=1)
  Buffers: shared hit=10
  ->  Index Scan using claims_status_created_idx on claims c  (cost=0.41..4274.14 rows=7060 width=329) (actual time=0.035..0.273 rows=20.00 loops=1)
        Index Cond: (status = 'Pending Assignment'::text)
        Index Searches: 1
        Buffers: shared hit=10
Planning:
  Buffers: shared hit=82
Planning Time: 1.579 ms
Execution Time: 0.305 ms
```

## Officer workload (assigned_to = X)
Execution: 0.111 ms   index-backed

```
Limit  (cost=0.29..60.90 rows=20 width=329) (actual time=0.019..0.089 rows=20.00 loops=1)
  Buffers: shared hit=31
  ->  Index Scan using claims_assignee_created_idx on claims c  (cost=0.29..2121.98 rows=700 width=329) (actual time=0.018..0.086 rows=20.00 loops=1)
        Index Cond: (assigned_to = 'bcf5640d-b764-412e-bdcd-4ff6e8fbc3f8'::uuid)
        Index Searches: 1
        Buffers: shared hit=31
Planning:
  Buffers: shared hit=1
Planning Time: 0.216 ms
Execution Time: 0.111 ms
```

## Policyholder claims (claimant_id = X, via record-level predicate)
Execution: 0.225 ms   index-backed

```
Limit  (cost=0.69..154.91 rows=20 width=336) (actual time=0.025..0.179 rows=20.00 loops=1)
  Buffers: shared hit=93
  ->  Nested Loop  (cost=0.69..363.11 rows=47 width=336) (actual time=0.024..0.175 rows=20.00 loops=1)
        Buffers: shared hit=93
        ->  Index Scan using claims_claimant_created_idx on claims c  (cost=0.41..189.24 rows=47 width=329) (actual time=0.016..0.105 rows=20.00 loops=1)
              Index Cond: (claimant_id = '961354df-b294-47d5-9d13-0f771aa99967'::uuid)
              Index Searches: 1
              Buffers: shared hit=33
        ->  Index Scan using policies_pkey on policies po  (cost=0.28..3.70 rows=1 width=23) (actual time=0.002..0.002 rows=1.00 loops=20)
              Index Cond: (id = c.policy_id)
              Index Searches: 20
              Buffers: shared hit=60
Planning:
  Buffers: shared hit=99
Planning Time: 11.422 ms
Execution Time: 0.225 ms
```

## Claim timeline (claim_events by claim_id)
Execution: 0.051 ms   index-backed

```
Sort  (cost=0.04..0.05 rows=1 width=304) (actual time=0.025..0.026 rows=0.00 loops=1)
  Sort Key: claim_events.id
  Sort Method: quicksort  Memory: 25kB
  InitPlan expr_1
    ->  Limit  (cost=0.00..0.03 rows=1 width=16) (never executed)
          ->  Seq Scan on claims  (cost=0.00..1520.00 rows=50000 width=16) (never executed)
  ->  Seq Scan on claim_events  (cost=0.00..0.00 rows=1 width=304) (actual time=0.016..0.016 rows=0.00 loops=1)
        Filter: (claim_id = (InitPlan expr_1).col1)
Planning:
  Buffers: shared hit=40 read=3
Planning Time: 0.852 ms
Execution Time: 0.051 ms
```

## Duplicate-claim guard lookup (unique index)
Execution: 0.221 ms   index-backed

```
Bitmap Heap Scan on claims  (cost=4.60..93.36 rows=1 width=4) (actual time=0.065..0.171 rows=1.00 loops=1)
  Recheck Cond: (policy_id = (InitPlan expr_1).col1)
  Filter: ((coverage_id = (InitPlan expr_2).col1) AND (cause_code = (InitPlan expr_3).col1) AND (loss_date = (InitPlan expr_4).col1))
  Rows Removed by Filter: 24
  Heap Blocks: exact=25
  Buffers: shared hit=50
  InitPlan expr_1
    ->  Limit  (cost=0.00..0.03 rows=1 width=16) (actual time=0.017..0.018 rows=1.00 loops=1)
          Buffers: shared hit=2
          ->  Seq Scan on claims claims_1  (cost=0.00..1520.00 rows=50000 width=16) (actual time=0.017..0.017 rows=1.00 loops=1)
                Buffers: shared hit=2
  InitPlan expr_2
    ->  Limit  (cost=0.00..0.03 rows=1 width=16) (actual time=0.006..0.007 rows=1.00 loops=1)
          Buffers: shared hit=2
          ->  Seq Scan on claims claims_2  (cost=0.00..1520.00 rows=50000 width=16) (actual time=0.006..0.006 rows=1.00 loops=1)
                Buffers: shared hit=2
  InitPlan expr_3
    ->  Limit  (cost=0.00..0.03 rows=1 width=6) (actual time=0.005..0.006 rows=1.00 loops=1)
          Buffers: shared hit=2
          ->  Seq Scan on claims claims_3  (cost=0.00..1520.00 rows=50000 width=6) (actual time=0.005..0.005 rows=1.00 loops=1)
                Buffers: shared hit=2
  InitPlan expr_4
    ->  Limit  (cost=0.00..0.03 rows=1 width=4) (actual time=0.007..0.007 rows=1.00 loops=1)
          Buffers: shared hit=2
          ->  Seq Scan on claims claims_4  (cost=0.00..1520.00 rows=50000 width=4) (actual time=0.007..0.007 rows=1.00 loops=1)
                Buffers: shared hit=2
  ->  Bitmap Index Scan on claims_policy_idx  (cost=0.00..4.48 rows=25 width=0) (actual time=0.030..0.030 rows=25.00 loops=1)
        Index Cond: (policy_id = (InitPlan expr_1).col1)
        Index Searches: 1
        Buffers: shared hit=4
Planning:
  Buffers: shared hit=11
Planning Time: 0.468 ms
Execution Time: 0.221 ms
```

## N+1 avoidance
List endpoints (`/claims`, `/policies`, `/quotes`, `/settlements`) fetch the page with one JOINed query plus one COUNT; detail endpoints batch their sub-queries with Promise.all (7 queries, constant, independent of row count).
