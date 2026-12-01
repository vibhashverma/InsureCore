# TODO / remaining work

## Needs something only the learner can provide
- [ ] Create a GitHub repo, push, run `scripts/setup-branch-protection.sh OWNER/REPO`, configure `staging`/`production` environments (+ required reviewers) and secrets; capture the first CI run for `evidence/assessment-11-cicd`.
- [ ] Install Docker; run `docker compose up -d --build`; fix first-run issues; capture `docker compose ps` health evidence (`evidence/assessment-09-docker`).
- [ ] Provision a VM + domain; deploy; capture HTTPS evidence, run the restore drill there (`docs/deployment/deployment-plan.md`).
- [ ] Replace CODEOWNERS placeholder teams with real handles.

## Engineering backlog (known gaps)
- [ ] httpOnly-cookie BFF + CSP header; MFA for staff.
- [ ] Real object storage adapter (S3/MinIO) with pre-signed uploads and AV scanning.
- [ ] BullMQ/Redis workers + distributed rate limiter (Redis is currently unused).
- [ ] `BUSINESS_TZ` setting; run date-boundary tests at several simulated clock times (INC-6 lesson).
- [ ] Premium collection/refund accounting; more endorsement types.
- [ ] Axe/Lighthouse accessibility checks in CI; load test; OpenTelemetry + alerting.
- [ ] Run the OpenAPI/Postman collection through newman in CI.
- [ ] Log list-call access to documents (INC-4 follow-up).
- [ ] Coverage editor and rule-diff view for underwriters.
- [ ] Practice an evaluator-introduced failure end to end (playbook: `docs/project-explanation`).
