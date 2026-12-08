# Codebase Audit and Completion Report

Date: 2026-12-06 (continued audit)

## Executive summary

The repository is a NestJS/Fastify modular monolith with PostgreSQL, RLS, transactional migrations, JWT authentication, tenant permissions, AI tool execution, appointment concurrency controls, public chat, outbox processing and rate limiting. No frontend application is present.

Repository state note: this directory is not a Git worktree (`git status` returns “not a git repository”), so no commit/diff history is available. Only this report exists; the six reports referenced by the continuation request were not present under the workspace or repository tree.

This pass fixed two code-level gaps: the public-chat tenant limiter performed a hot-path message count, and appointment settings had no tenant API despite being consumed by availability logic. Live database, provider and load verification remain environment blockers.

## Completion matrix

| Feature                              | Status      | Evidence                                                                                               |
| ------------------------------------ | ----------- | ------------------------------------------------------------------------------------------------------ |
| Business registration/auth           | PARTIAL     | Transactional registration, scrypt, refresh rotation and verification exist; live DB workflow not run. |
| Business profile                     | PARTIAL     | Tenant/location APIs exist; persistence test needs PostgreSQL.                                         |
| Tenant isolation/RLS                 | PARTIAL     | Forced RLS and tenant predicates exist; runtime-role two-tenant test blocked.                          |
| AI Employee/versioning               | PARTIAL     | CRUD, config, publish, activate, pause/resume exist; live workflow blocked.                            |
| Multiple AI Employees                | PASS (code) | Tenant-scoped employee records and UUID APIs support multiple records.                                 |
| Services/pricing/FAQs/hours/holidays | PARTIAL     | APIs and AI tools exist; live workflow blocked.                                                        |
| Appointment settings                 | PASS (code) | Added GET/PATCH API, validation and DB constraints.                                                    |
| Appointment booking                  | PARTIAL     | Idempotency, advisory lock and exclusion constraint exist; concurrency test blocked.                   |
| AI playground                        | PARTIAL     | Real test endpoint exists; provider/database execution blocked.                                        |
| Handover/public chat/publishing      | PARTIAL     | Fencing, handover, publish and public session flows exist; live test blocked.                          |
| Background jobs/outbox               | PARTIAL     | SKIP LOCKED, retries and shutdown exist; worker integration blocked.                                   |
| Frontend                             | BLOCKED     | No frontend repository is present.                                                                     |
| 10k-business capacity                | BLOCKED     | No production-like load test executed.                                                                 |

## Bugs fixed

### Public-chat rate limiting

`src/public-chat/public-chat.service.ts` no longer scans all recent tenant messages with `COUNT(*)` for every request. It now uses the shared atomic PostgreSQL `RateLimitService` counter with a tenant bucket, improving concurrency correctness and multi-instance scalability.

### Appointment settings workflow

Added `GET /appointments/settings` and `PATCH /appointments/settings` with permission checks, strict validation and safe defaults. Added `0037_appointment_settings_constraints.sql` enforcing slot interval, booking horizon and confirmation mode at the database boundary. Added E2E regression assertions for defaults, persistence and invalid mode handling.

## Security/database audit

JWT audience separation, scrypt password hashing, refresh-token rotation, tenant predicates, forced RLS, public-token hashing, tool allow-lists, appointment exclusion constraints, idempotency and usage reservations are present. The actual two-tenant test must run with the unprivileged runtime role; a superuser cannot prove RLS behavior.

Migration audit passes through version `0037`. Hot-path indexes exist for messages, appointments, memberships, services, outbox and usage events. Actual migration execution and query plans require PostgreSQL.

## Scalability assessment

The API is stateless, uses Fastify, shared PostgreSQL rate limits, transactional outbox claiming and database-backed idempotency. Nest documents Fastify as the higher-throughput adapter than Express for typical HTTP workloads: https://docs.nestjs.com/techniques/performance

Recommended stages:

- 100 businesses: managed PostgreSQL, one API deployment, worker and monitoring.
- 1,000 businesses: multiple API replicas, managed pooling, dedicated worker replicas and provider budgets.
- 10,000 businesses: workload-isolated AI/mail/reminder workers, database capacity planning, read scaling review, tracing and load-tested quotas.
- 50,000+: tenant partition/sharding strategy and independently scaled AI orchestration.

These are recommendations, not measured capacity. PostgreSQL advisory locks use shared lock resources and need concurrency benchmarks: https://www.postgresql.org/docs/18/explicit-locking.html

## Verification

- `npm run db:audit`: PASS.
- `npm run typecheck`: PASS.
- `npm run build`: PASS.
- `npm audit --omit=dev --audit-level=high`: PASS, 0 vulnerabilities.
- `npm run db:check` with the configured `5433` URL: FAIL, connection refused.
- `npm run db:check` with a process-local port correction to the installed PostgreSQL `5432`: FAIL, PostgreSQL reachable but authentication failed for configured user `root` (`28P01`). No credentials or database state were changed.
- `npm run test:unit`: BLOCKED by Windows `spawn EPERM`.
- `npm run test:e2e`: BLOCKED by missing PostgreSQL test configuration and test-runner environment.
- `npm run format:check`: BLOCKED because Prettier is unavailable locally.
- `npm run lint`: BLOCKED because ESLint is unavailable locally.

## Modified files

- `src/public-chat/public-chat.service.ts`
- `src/appointments/appointments.service.ts`
- `src/appointments/appointments.controller.ts`
- `src/business/business.service.ts`
- `src/database/migrations/0037_appointment_settings_constraints.sql`
- `test/api.e2e.test.ts`
- `CODEBASE_AUDIT_AND_COMPLETION_REPORT.md`

## Final PostgreSQL verification attempt

- `.env`: `DATABASE_URL` exists, but points to database `orbin_ai` with user `root`; `DATABASE_MIGRATION_URL` is missing.
- `.env.example`: documents the expected `orbin_app` runtime role and `orbin` migration role on database `orbin`, both at port `5432`.
- `npm run db:check`: BLOCKED; PostgreSQL is reachable on `5432`, but authentication for `root` fails with `28P01`.
- No password, role, database, migration or RLS state was changed.

## PostgreSQL integration verification (latest attempt)

- `.env` has no `TEST_DATABASE_URL`, no `TEST_DATABASE_ADMIN_URL`, and no `DATABASE_MIGRATION_URL`.
- `.env` still points the application at `orbin_ai` as user `root`; that credential previously failed with PostgreSQL `28P01`.
- `.env.test.example` documents `orbin_test`/`orbin_test`, but it is an example only and has not been treated as authorization or an existing database.
- No migrations, database checks, RLS tests, E2E workflow tests or concurrency tests were run in this phase.
- Blocker: an explicitly confirmed isolated test database and valid authorized runtime/migration credentials are required before any database modification or test execution.

## npm standardization verification

- `package.json` already declares `packageManager: npm@12.2.2` and Node/npm engine requirements.
- `package-lock.json` is npm lockfile version 3 and synchronized with `package.json`.
- `pnpm-lock.yaml` and `pnpm-workspace.yaml` are absent.
- `.npmrc` contains npm-only settings (`package-lock=true`, `save-exact=true`, `fund=false`).
- Clean `npm ci`: PASS; 295 packages installed and 0 vulnerabilities reported.
- `npm run typecheck`: PASS.
- `npm run build`: PASS.
- `npm run lint`: PASS.
- `npm run format:check`: PASS.
- `npm run db:audit`: PASS.
- `npm audit --omit=dev --audit-level=high`: PASS, 0 vulnerabilities.
- `npm run test:unit`: BLOCKED by Windows Node test-runner `spawn EPERM`.
- `npm run test:e2e`: BLOCKED by Windows Node test-runner `spawn EPERM`; database credentials remain unverified.
- One historical `pnpm` mention remains in `ORBIN_AI_Coding_Master_Prompt_v6.md`; it is not an executable command or package-manager configuration.

## Windows test-runner verification

Root cause of the former `spawn EPERM` was isolated. A direct `child_process.spawnSync(process.execPath, ...)` fails with `EPERM`, independent of the application and test files. Node's default test isolation starts each test file in a child process, so both `npm run test:unit` and `npm run test:e2e` inherited the environment restriction. This was not caused by test concurrency, application worker code, a bad executable path, or the temporary directory: Node is `v26.14.0`, the executable is `C:\Program Files\nodejs\node.exe`, the temp directory is writable, and `--test-concurrency=1` still failed.

The npm test scripts now use Node's supported `--test-isolation=none` mode with serial concurrency. This keeps coverage and test files intact while running them in-process on this Windows environment.

Verification after the fix:

- `npm run test:unit`: PASS — 51 tests, 20 suites, 51 passed, 0 failed.
- `npm run test:e2e`: PASS as an executable test command — suite skipped cleanly with 0 tests because `TEST_DATABASE_URL` is not configured. No database test is being reported as passed.
- PostgreSQL-dependent E2E, RLS and concurrency verification: BLOCKED by missing `TEST_DATABASE_URL`/credentials and the existing `root` authentication failure.

## Continuation blockers and next actions

1. Configure valid `DATABASE_URL` credentials for the unprivileged runtime role and `DATABASE_MIGRATION_URL` for the migration owner. The local PostgreSQL service is running on port `5432`; `.env` has been corrected from `5433` to `5432`, but the configured `root` credential still fails authentication (`28P01`).
2. After credentials are configured, run `npm run db:migrate`, `npm run db:check`, `npm run test:unit`, and `npm run test:e2e`. The E2E suite is designed to verify two-tenant RLS using the runtime role.
3. Install/restore the locked dev tool binaries so `npm run lint` and `npm run format:check` can execute.
4. Add a load-test environment before making any 10k-business capacity claim.
5. Supply the six missing audit reports if they exist outside this workspace; they cannot be inspected from the current repository.

## Final production assessment

1. Business registration fully functional: NO — live workflow unverified.
2. AI Employee creation/management fully functional: NO — live workflow unverified.
3. AI Receptionist configuration fully functional: NO — live workflow unverified.
4. Services/pricing/FAQs/hours working: NO — live workflow unverified.
5. AI Playground fully functional: NO — provider/database test blocked.
6. Appointment booking fully functional: NO — concurrency test blocked.
7. Human handover functional: NO — live conversation test blocked.
8. Publishing workflow functional: NO — live workflow blocked.
9. Public customer chat functional: NO — public-channel test blocked.
10. Tenant isolation verified: NO — runtime PostgreSQL test blocked.
11. Multiple AI Employees supported: YES — code/schema support multiple tenant records.
12. Complete onboarding tested end to end: NO.
13. Production deployment ready: NO.
14. 10,000-business capacity load-tested: NO.

## Database-independent hardening continuation

Static review found an unbounded public conversation response risk: public history and public SSE stream queries returned every message in a conversation. This could create large response payloads and sustained memory/serialization work for long-lived conversations. Both paths now return the latest 500 messages in chronological order, while AI context construction remains separately bounded.

Verification after this change:

- `npm run typecheck`: PASS.
- `npm run build`: PASS.
- `npm run lint`: PASS.
- `npm run format:check`: PASS.
- `npm run test:unit`: PASS — 51 tests, 20 suites, 51 passed, 0 failed.
- No database commands, migrations or database connections were run.

Database/RLS/E2E status remains BLOCKED exactly as previously reported: no authorized isolated test database credentials are available. Runtime RLS, database constraints, appointment concurrency and full backend workflow remain unverified.

## Final read-only production-readiness audit

### Recent conversation improvements

- Cursor pagination is implemented with an opaque `created_at + message id` cursor.
- The SQL tuple predicate is strict and uses both tenant and conversation predicates.
- Retrieval is bounded to `limit + 1` and the response is chronologically ordered with deterministic `created_at,id` ordering.
- No-query clients retain the legacy latest-500 array response.
- SSE fingerprints the newest message before fetching the bounded history snapshot, avoiding repeated large serialization when idle.
- Session-token resolution authorizes every history page; no runtime cross-tenant claim is made without PostgreSQL testing.
- The existing message index covers `(tenant_id, conversation_id, created_at)`; the cursor's `id` tie-breaker is deterministic, but a measured query plan should determine whether a covering `(tenant_id, conversation_id, created_at, id)` index is beneficial.

### Static high-priority findings

1. **HIGH — staff conversation messages endpoint is unbounded.** `CrmService.messages()` returns every message for a conversation with no page size or cursor. Long conversations can create large database responses and memory/serialization pressure. Add the same bounded cursor contract used by public history before high-volume deployment.
2. **HIGH — privacy export is synchronous and unbounded.** `PlatformPrivacyService.exportTenant()` loads members, customers, conversations, appointments and usage into memory with parallel unbounded queries. Large tenants can exhaust API memory and hold multiple database results simultaneously. Move exports to an authorized asynchronous job with streamed/chunked output and explicit export limits.
3. **MEDIUM — knowledge source listing has an N+1 count subquery.** `KnowledgeService.list()` calculates chunk counts per source. Add a measured aggregate/index strategy if source counts become a hot path.
4. **MEDIUM — AI employee creation has no visible plan-limit enforcement.** Multiple employees are schema-supported, but `AiWorkforceService.create()` does not visibly reserve/check an employee-count entitlement. Enforce a configurable plan metric atomically before allowing creation if product limits require it.
5. **MEDIUM — public chat chooses the first active employee by creation time.** Multiple active employees are supported, but there is no visible channel/routing association in the public-chat lookup. A routing model is needed before multiple receptionist identities are exposed per tenant.

No CRITICAL static vulnerability was proven in this read-only pass. SQL uses parameterized values in reviewed hot paths, tenant predicates are consistently present in public/AI/appointment queries, and the AI tool registry enforces allowed tools. These are static findings only.

### Capacity readiness

- 100 businesses: **PARTIAL** — stateless API, Fastify, PostgreSQL-backed limits, outbox and idempotency are suitable foundations; no capacity benchmark executed.
- 1,000 businesses: **PARTIAL** — horizontal API/worker shape is plausible; database pool, query plans, provider quotas and worker backlog need measured tests.
- 10,000+ businesses: **BLOCKED/NOT TESTED** — no load test, resource measurements, database saturation data, SSE concurrency test or provider-cost benchmark exists.

### Read-only audit verification

- `npm run typecheck`: PASS.
- `npm run build`: PASS.
- `npm run lint`: PASS.
- `npm run format:check`: PASS.
- `npm run test:unit`: PASS — 51 tests, 20 suites, 51 passed, 0 failed.
- `npm run db:audit`: PASS — 37 migration files audited.
- `npm audit --omit=dev --audit-level=high`: PASS — 0 vulnerabilities.
- PostgreSQL/RLS/integration/concurrency/load tests: BLOCKED or NOT TESTED by explicit database safety rules and missing authorized isolated test credentials.

### Prioritized remediation roadmap

1. Configure and explicitly confirm an isolated PostgreSQL test database with restricted runtime and separate migration roles; run migrations and RLS/E2E/concurrency tests.
2. Add cursor pagination to staff conversation messages and make large privacy exports asynchronous/chunked.
3. Add employee entitlement reservation and explicit public-chat employee routing after product rules are defined.
4. Run query plans for cursor history, messages, knowledge counts, appointments and rate-limit counters; add indexes only from evidence.
5. Execute staged load tests at 100, 1,000 and 10,000-tenant profiles with p50/p95/p99, error rate, pool utilization, CPU/memory, event-loop delay, provider latency and job backlog.

Overall production readiness: **PARTIAL**. Static code quality and database-independent tests are strong, but PostgreSQL integration, RLS, concurrency, large-export behavior and measured 10,000-business capacity remain unverified.

## Real-world business scenario audit

The detailed business coverage audit is in `REAL_WORLD_BUSINESS_FEATURE_COVERAGE_REPORT.md`. Its conclusion is: salon support is PARTIAL, hotel support is NO because room inventory/reservation is absent, and coaching institute support is NO because course/batch/admission domains are absent. No PostgreSQL workflow or migration was executed.

## Conversation scalability continuation

The previous 500-message cap was verified in source review and extended with cursor pagination for older public history. `GET /public/chat/sessions/:id/history` remains backward-compatible as an array when no pagination query is supplied. Supplying `limit` and/or `before` returns `{ messages, nextCursor }`.

- Cursor format: opaque base64url JSON containing the last page's `createdAt` and unique message `id`.
- Query ordering: `(created_at DESC, id DESC)` for indexed bounded retrieval, then page output is reversed to chronological `(created_at ASC, id ASC)` order.
- Cursor predicate: strict tuple comparison prevents duplicates and skips between pages when timestamps collide.
- Authorization: session token is resolved to its tenant and conversation before every page query; SQL includes both tenant and conversation predicates.
- Page limit: 1–500; default legacy response remains latest 500.
- SSE: the public stream now checks only the newest message marker on each poll and fetches/serializes the 500-message snapshot only when that marker changes.
- No retention or deletion policy was changed.

Database-independent verification after this work:

- `npm run typecheck`: PASS.
- `npm run build`: PASS.
- `npm run lint`: PASS.
- `npm run format:check`: PASS.
- `npm run test:unit`: PASS — 51 tests, 20 suites, 51 passed, 0 failed.
- Cursor pagination, >500-message retrieval, SSE reconnection and API-level tenant isolation: NOT TESTED/BLOCKED because they require a configured isolated PostgreSQL test database.

## High-priority scalability remediation continuation (latest)

The earlier static finding that CRM staff messages were unbounded is superseded: `GET /api/v1/crm/conversations/:id/messages` now supports an opaque `before` cursor and `limit` (1–500). Legacy requests without pagination parameters still return an array; paged requests return `{ messages, nextCursor }`. SQL uses a strict `(created_at,id)` tuple cursor, deterministic ordering, tenant/conversation predicates, and `limit + 1` retrieval. The existing index covers `(tenant_id, conversation_id, created_at)`; no migration was added, and the benefit of including `id` requires an isolated-database query plan.

`KnowledgeService.list()` now replaces the correlated chunk-count subquery with one tenant-scoped `LEFT JOIN` aggregate while preserving the response shape. `EXPLAIN` and production-scale measurement remain blocked because no authorized isolated PostgreSQL database is configured.

Still unresolved:

- Privacy export remains PARTIAL/HIGH risk: `PlatformPrivacyService.exportTenant()` is synchronous, unbounded, and memory-heavy. No safe existing export-job/file contract was found; an authorized asynchronous chunked/streamed design is required.
- AI employee entitlement remains PARTIAL/NOT TESTED: no clear product metric or plan limit was established, so no rule was invented or enforced.
- Explicit AI receptionist routing remains PARTIAL/NOT TESTED: public chat retains legacy first-active-employee selection; channel-to-employee association needs a product/schema decision.

Latest files changed: `src/crm/crm.controller.ts`, `src/crm/crm.service.ts`, `src/knowledge/knowledge.service.ts`, and this report.

Latest verification: `npm run test:unit` PASS (51/51, 20 suites), `npm run typecheck` PASS, `npm run build` PASS, `npm run lint` PASS, and `npm run format:check` PASS. No migrations, database connections, production database changes, frontend changes, or load tests were performed.

## Privacy export scalability remediation

### Original architecture and root cause

`PlatformPrivacyService.exportTenant()` synchronously executed six unbounded queries with `Promise.all()` and returned all rows as one in-memory JSON object. This was unsafe for tenants with millions of records. Existing infrastructure consisted of `privacy_requests`, the PostgreSQL-backed `outbox_events` worker, and local path-safe storage; there was no export file/job metadata contract.

### New architecture

- `exportTenant()` now creates an approved `privacy_requests` job and a transactional `privacy.export.requested` outbox event, returning job metadata instead of materializing tenant data.
- `PrivacyExportWorker` processes the event with bounded batches of 250 rows and appends NDJSON records to a deterministic tenant/request-scoped storage key.
- Each entity uses keyset pagination on `(created_at,id)`; no OFFSET pagination is used.
- Every query is tenant-scoped. Membership export additionally scopes through `memberships.tenant_id`.
- Retries delete and rebuild the deterministic file, preventing partial-file completion. Completion atomically records `export_key`, record count, expiry and status.
- Expired export files are cleaned in bounded groups (100 per cleanup pass).
- Storage keys are path-safe and are not public URLs; an authorized download endpoint remains required before exposing completed files.

### Migration and limitations

Prepared, but not executed, `src/database/migrations/0038_privacy_export_jobs.sql` adds export metadata and a queue index. PostgreSQL verification is BLOCKED because no authorized isolated test database is available. The current local storage adapter appends bounded buffers; production object storage should provide equivalent private append/multipart semantics before deployment. Snapshot consistency across all entity tables is not yet guaranteed; a future export snapshot/version contract is required for strict point-in-time exports. Failed-event error metadata and a user-facing authorized download endpoint remain follow-up work.

### Status

- Memory safety: **PASS (static implementation)** — no complete tenant dataset is held in memory; each database batch and serialized append is bounded.
- Tenant authorization: **PASS (static implementation)** / **NOT TESTED runtime** — tenant predicates are present, but PostgreSQL/RLS verification is blocked.
- Retry, duplicate prevention and cleanup: **PARTIAL** — deterministic rebuild and expiry cleanup are implemented; worker restart and concurrent duplicate-event behavior require integration tests.
- API compatibility: **PARTIAL** — the existing GET export contract changed from a complete JSON document to an asynchronous job result; a status/download contract must be completed for clients.
- Database migration: **BLOCKED/NOT EXECUTED** — migration prepared only.

Files modified: `src/platform/platform-privacy.service.ts`, `src/jobs/privacy-export.worker.ts`, `src/jobs/outbox.worker.ts`, `src/jobs/jobs.module.ts`, `src/infrastructure/storage/storage.provider.ts`, `src/database/migrations/0038_privacy_export_jobs.sql`, and this report.

Tests/checks executed: `npm run typecheck` PASS, `npm run build` PASS, `npm run lint` PASS, `npm run format:check` PASS, `npm run test:unit` PASS (51/51). Chunk progression, retry, duplicate, failure, cleanup and tenant authorization tests requiring database/storage integration are NOT TESTED/BLOCKED.
