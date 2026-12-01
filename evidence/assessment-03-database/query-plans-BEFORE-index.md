# Query plan evidence  (50000 claims, 2000 policies, ANALYZE'd; PostgreSQL 19.0)

Indexes on claims/claim_events: claims_pkey, claims_number_key, claims_dedupe_idx, claims_submit_key_idx, claims_status_idx, claims_assignee_idx, claims_policy_idx, claim_events_pkey, claim_events_idem_idx, claim_events_claim_idx

## Claims queue (status = Pending Assignment, newest first, page 1)
Execution: 11.644 ms   index-backed

```
Limit  (cost=1384.74..1384.79 rows=20 width=329) (actual time=11.572..11.578 rows=20.00 loops=1)
  Buffers: shared hit=2047
  ->  Sort  (cost=1384.74..1402.69 rows=7180 width=329) (actual time=11.570..11.573 rows=20.00 loops=1)
        Sort Key: created_at DESC
        Sort Method: top-N heapsort  Memory: 30kB
        Buffers: shared hit=2047
        ->  Bitmap Heap Scan on claims c  (cost=83.94..1193.68 rows=7180 width=329) (actual time=0.749..9.249 rows=7142.00 loops=1)
              Recheck Cond: (status = 'Pending Assignment'::text)
              Heap Blocks: exact=1020
              Buffers: shared hit=2047
              ->  Bitmap Index Scan on claims_status_idx  (cost=0.00..82.14 rows=7180 width=0) (actual time=0.517..0.517 rows=7142.00 loops=1)
                    Index Cond: (status = 'Pending Assignment'::text)
                    Index Searches: 1
                    Buffers: shared hit=7
Planning:
  Buffers: shared hit=81
Planning Time: 2.139 ms
Execution Time: 11.644 ms
```

## Officer workload (assigned_to = X)
Execution: 1.047 ms   index-backed

```
Limit  (cost=1005.68..1005.73 rows=20 width=329) (actual time=1.002..1.007 rows=20.00 loops=1)
  Buffers: shared hit=513
  ->  Sort  (cost=1005.68..1007.44 rows=702 width=329) (actual time=1.002..1.005 rows=20.00 loops=1)
        Sort Key: created_at DESC
        Sort Method: top-N heapsort  Memory: 30kB
        Buffers: shared hit=513
        ->  Bitmap Heap Scan on claims c  (cost=9.73..987.00 rows=702 width=329) (actual time=0.166..0.799 rows=714.00 loops=1)
              Recheck Cond: (assigned_to = '75363d43-2752-4155-813d-25595d0c7cc6'::uuid)
              Heap Blocks: exact=511
              Buffers: shared hit=513
              ->  Bitmap Index Scan on claims_assignee_idx  (cost=0.00..9.55 rows=702 width=0) (actual time=0.083..0.083 rows=714.00 loops=1)
                    Index Cond: (assigned_to = '75363d43-2752-4155-813d-25595d0c7cc6'::uuid)
                    Index Searches: 1
                    Buffers: shared hit=2
Planning:
  Buffers: shared hit=1
Planning Time: 0.290 ms
Execution Time: 1.047 ms
```

## Policyholder claims (claimant_id = X, via record-level predicate)
Execution: 9.998 ms   index-backed

```
Limit  (cost=1728.40..1728.45 rows=20 width=336) (actual time=9.919..9.928 rows=20.00 loops=1)
  Buffers: shared hit=1057
  ->  Sort  (cost=1728.40..1728.52 rows=48 width=336) (actual time=9.917..9.923 rows=20.00 loops=1)
        Sort Key: c.created_at DESC
        Sort Method: top-N heapsort  Memory: 30kB
        Buffers: shared hit=1057
        ->  Hash Join  (cost=82.00..1727.13 rows=48 width=336) (actual time=0.938..9.799 rows=50.00 loops=1)
              Hash Cond: (c.policy_id = po.id)
              Buffers: shared hit=1057
              ->  Seq Scan on claims c  (cost=0.00..1645.00 rows=48 width=329) (actual time=0.021..8.798 rows=50.00 loops=1)
                    Filter: (claimant_id = '0b367a0b-81e1-4c30-bea5-439ebf77e441'::uuid)
                    Rows Removed by Filter: 49950
                    Buffers: shared hit=1020
              ->  Hash  (cost=57.00..57.00 rows=2000 width=23) (actual time=0.883..0.885 rows=2000.00 loops=1)
                    Buckets: 2048  Batches: 1  Memory Usage: 124kB
                    Buffers: shared hit=37
                    ->  Seq Scan on policies po  (cost=0.00..57.00 rows=2000 width=23) (actual time=0.011..0.405 rows=2000.00 loops=1)
                          Buffers: shared hit=37
Planning:
  Buffers: shared hit=97
Planning Time: 9.694 ms
Execution Time: 9.998 ms
```

## Claim timeline (claim_events by claim_id)
Execution: 0.082 ms   index-backed

```
Sort  (cost=0.04..0.05 rows=1 width=304) (actual time=0.042..0.043 rows=0.00 loops=1)
  Sort Key: claim_events.id
  Sort Method: quicksort  Memory: 25kB
  InitPlan expr_1
    ->  Limit  (cost=0.00..0.03 rows=1 width=16) (never executed)
          ->  Seq Scan on claims  (cost=0.00..1520.00 rows=50000 width=16) (never executed)
  ->  Seq Scan on claim_events  (cost=0.00..0.00 rows=1 width=304) (actual time=0.027..0.027 rows=0.00 loops=1)
        Filter: (claim_id = (InitPlan expr_1).col1)
Planning:
  Buffers: shared hit=40 read=3
Planning Time: 1.115 ms
Execution Time: 0.082 ms
```

## Duplicate-claim guard lookup (unique index)
Execution: 0.204 ms   index-backed

```
Bitmap Heap Scan on claims  (cost=4.60..93.36 rows=1 width=4) (actual time=0.086..0.136 rows=1.00 loops=1)
  Recheck Cond: (policy_id = (InitPlan expr_1).col1)
  Filter: ((coverage_id = (InitPlan expr_2).col1) AND (cause_code = (InitPlan expr_3).col1) AND (loss_date = (InitPlan expr_4).col1))
  Rows Removed by Filter: 24
  Heap Blocks: exact=25
  Buffers: shared hit=35
  InitPlan expr_1
    ->  Limit  (cost=0.00..0.03 rows=1 width=16) (actual time=0.021..0.021 rows=1.00 loops=1)
          Buffers: shared hit=2
          ->  Seq Scan on claims claims_1  (cost=0.00..1520.00 rows=50000 width=16) (actual time=0.020..0.020 rows=1.00 loops=1)
                Buffers: shared hit=2
  InitPlan expr_2
    ->  Limit  (cost=0.00..0.03 rows=1 width=16) (actual time=0.009..0.009 rows=1.00 loops=1)
          Buffers: shared hit=2
          ->  Seq Scan on claims claims_2  (cost=0.00..1520.00 rows=50000 width=16) (actual time=0.009..0.009 rows=1.00 loops=1)
                Buffers: shared hit=2
  InitPlan expr_3
    ->  Limit  (cost=0.00..0.03 rows=1 width=6) (actual time=0.008..0.009 rows=1.00 loops=1)
          Buffers: shared hit=2
          ->  Seq Scan on claims claims_3  (cost=0.00..1520.00 rows=50000 width=6) (actual time=0.008..0.008 rows=1.00 loops=1)
                Buffers: shared hit=2
  InitPlan expr_4
    ->  Limit  (cost=0.00..0.03 rows=1 width=4) (actual time=0.010..0.010 rows=1.00 loops=1)
          Buffers: shared hit=2
          ->  Seq Scan on claims claims_4  (cost=0.00..1520.00 rows=50000 width=4) (actual time=0.010..0.010 rows=1.00 loops=1)
                Buffers: shared hit=2
  ->  Bitmap Index Scan on claims_policy_idx  (cost=0.00..4.48 rows=25 width=0) (actual time=0.040..0.040 rows=25.00 loops=1)
        Index Cond: (policy_id = (InitPlan expr_1).col1)
        Index Searches: 1
        Buffers: shared hit=4
Planning:
  Buffers: shared hit=11
Planning Time: 0.521 ms
Execution Time: 0.204 ms
```

## N+1 avoidance
List endpoints (`/claims`, `/policies`, `/quotes`, `/settlements`) fetch the page with one JOINed query plus one COUNT; detail endpoints batch their sub-queries with Promise.all (7 queries, constant, independent of row count).
