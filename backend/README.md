# ORBIN AI Backend

NestJS modular monolith backend for ORBIN AI. This repository intentionally excludes frontend, widget UI, mobile apps, Docker, Redis, and CI/CD.

## Native setup

1. Install Node.js (≥ 20.19; developed on 26), npm, and PostgreSQL with `btree_gist` available.
2. Create a database and the two roles described under [Database roles](#database-roles), then copy `.env.example` to `.env`.
3. Set `DATABASE_URL` (runtime role), `DATABASE_MIGRATION_URL` (owner role), a random `JWT_ACCESS_SECRET`, and `WEBHOOK_SECRET` (each secret at least 32 characters).
4. Install and verify:

```bash
npm ci            # installs exactly what package-lock.json pins
npm run db:check
npm run db:migrate
npm run typecheck
npm run build
npm test
```

Run the API with `npm run dev` (or `npm start` after `npm run build`). Health endpoints are `/api/v1/health/live` and `/api/v1/health/ready`. The OpenAPI document is served at `/docs-json` (and `/docs-yaml`); the Swagger UI at `/docs` additionally needs `npm install @fastify/static`.

## Database roles

Tenant isolation is enforced by PostgreSQL row-level security (RLS). Policies are bypassed by superusers, `BYPASSRLS` roles and (unless forced) table owners, so the application **must** connect as a separate, unprivileged runtime role:

```sql
CREATE ROLE orbin LOGIN PASSWORD '...';            -- owner: runs migrations (DATABASE_MIGRATION_URL)
CREATE ROLE orbin_app LOGIN PASSWORD '...';        -- runtime: used by the API (DATABASE_URL)
GRANT USAGE ON SCHEMA public TO orbin_app;
-- after `npm run db:migrate`, and as the owner role:
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO orbin_app;
ALTER DEFAULT PRIVILEGES FOR ROLE orbin IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO orbin_app;
```

Every query runs in a short transaction that sets `app.tenant_id` / `app.user_id` from the verified access token (see `TenantContextInterceptor` and `DatabaseService`). Requests without a tenant context see no tenant-owned rows. A small number of trusted server paths (authentication, platform administration behind MFA, the outbox worker, public-chat session lookup) run in an explicit `system` context that sets `app.rls_bypass`.

## Migration policy

Migrations in `src/database/migrations` are append-only and run in filename order through `npm run db:migrate`. The runner records applied versions in `schema_migrations`, uses one transaction per migration, and rolls back failed migrations. Do not use schema auto-sync in production.

## Current backend surfaces

Authentication, tenant/RBAC foundation, business setup, categories, staff, AI workforce configuration, knowledge sources, CRM, conversations, appointments, notifications, analytics, platform administration, mock AI test mode, public chat, idempotency/outbox foundations, and migration tooling.

Plan limits (`GET /subscription/limits`, and the AI quota enforced by `reserve_usage`) count usage per calendar month in UTC. Public chat replies draw on the same AI quota; when it is exhausted the conversation is handed over to staff instead of returning an error to the visitor.

External integrations are simulated or adapter-only until explicitly configured. Mock behavior must not be represented as live provider functionality: AI responses carry `provider` and `simulated`, billing responses carry `simulated: true`, and reminder "delivery" only updates status.

## AI receptionist

An AI employee answers customers in public chat (and staff in the `POST /ai-employees/:id/test` playground, which needs `ai.test`). It may only use the tools allowed in its published configuration (`allowedTools`):

| Tool                     | What it does                                                                                                                                                                                                                                                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_business_info`      | Name, address, time zone, today's local date, weekly hours, active services (ids, prices, durations), holidays in the next 60 days                                                                                                                                                                                        |
| `search_knowledge`       | Searches approved knowledge sources                                                                                                                                                                                                                                                                                       |
| `check_availability`     | Free start times for a service on a local date (hours, holidays, staff schedules, buffers and existing bookings respected)                                                                                                                                                                                                |
| `book_appointment`       | Books a free time for a named customer with an email or phone number. Finds or creates the customer, links them to the conversation and records the `created` event with actor `ai`. Status follows `confirm_mode`. At most 2 AI bookings per conversation. **The playground never writes: bookings there are dry runs.** |
| `handover_to_human`      | Hands the conversation to staff; the AI stops answering until staff return it                                                                                                                                                                                                                                             |
| `find_my_appointments`   | Lists the upcoming appointments the customer of **this chat** may manage (see below)                                                                                                                                                                                                                                      |
| `verify_customer`        | Emails a 6-digit code to a returning customer, then checks the code they type                                                                                                                                                                                                                                             |
| `cancel_appointment`     | Cancels one of those appointments, after the customer confirms                                                                                                                                                                                                                                                            |
| `reschedule_appointment` | Moves one of those appointments to a free time, after the customer confirms                                                                                                                                                                                                                                               |

### Changing or cancelling appointments in chat

The tools never trust ids or names the model passes in. A chat may only see and change:

1. appointments booked by the AI **in the same conversation**, or
2. appointments of a customer who proved, **in this conversation**, that they own the email address on file: `verify_customer` emails a code (hashed, 10 minutes, 5 attempts, at most 3 codes per conversation per hour; unknown addresses get the same answer and no email), and a correct code is valid for that conversation for 24 hours.

Changes take two steps. The first call returns a proposal and stores it as a pending action; the change happens only when a **later customer message** confirms it (the model calling again with `confirm: true` in the same turn, or after 15 minutes, is refused). Proposals are single-use and tied to the exact appointment and new time. Cancellations and reschedules record `cancelled` / `rescheduled` events with actor `ai`, cancel pending reminders, and appear in the reply as `appointmentChanges`. The staff playground never changes appointments.

Every booking path (staff API, AI booking, AI reschedule) takes a per-tenant transaction lock and re-checks the slot inside it, so two conversations racing for the same time can never both get it; the loser is offered other times.

### Languages

The customer's language is detected from their message (script and common words; short replies such as "ok" keep the conversation's earlier language). The AI replies in it when it is one of the employee's configured `languages`, otherwise in the first configured language. Fixed messages (handover notice, provider fallback, medical-topic refusal) are translated for English, Hindi, Spanish, French, German, Portuguese and Arabic, and requests for a human or medical topics are recognised in those languages. The reply carries the `language` used.

The model can call tools for up to `AI_MAX_TOOL_ITERATIONS` rounds per reply. If it is still calling tools after that, the reply apologises and the conversation is handed over. Earlier messages of the conversation are sent as context, trimmed to about `AI_MAX_CONTEXT_TOKENS`. A customer explicitly asking for a person is always handed over when `handover_to_human` is allowed. Tool failures are returned to the model as error messages, never as raw internals. A reply reports the tools called (`toolCalls`: name, arguments, ok/error, but not the tool output), `handover` and the booked `appointment`.

With the default mock provider the receptionist is deterministic: it answers hours, services and address questions, walks a booking through service, date, time, name and contact over several messages, and handles cancel/reschedule requests. It exists for development and tests: **startup fails with `LLM_PROVIDER=mock` when `NODE_ENV=production`.** With `LLM_PROVIDER=openai-compatible` (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`) the tools are sent in Chat Completions function-calling format; 429/5xx/timeouts are retried `AI_PROVIDER_RETRIES` times (honouring `Retry-After`), models that reject `max_tokens` or a custom `temperature` are handled, and at most `AI_MAX_CONCURRENT_REQUESTS` provider calls run at once per process. `npm run test:live` exercises a configured provider for real (see [Tests](#tests)).

## Email

Verification, password-reset and invitation emails, and customer verification codes, are written to the outbox **in the same transaction** as the token they carry, and sent by the outbox worker (`JOBS_ENABLED=true`) with retries. Payloads are encrypted at rest (AES-256-GCM, key from `MAIL_ENCRYPTION_KEY` or derived from `JWT_ACCESS_SECRET`) and replaced by a redacted marker once sent. Links point at `APP_PUBLIC_URL` (`/verify-email?token=`, `/reset-password?token=`, `/accept-invitation?token=`).

`MAIL_PROVIDER`: `mock` (kept in memory, tests), `log` (logs a masked line, local development) or `smtp` (required in production). The SMTP client uses only Node's `net`/`tls`: implicit TLS (`SMTP_SECURE=true`, port 465) or STARTTLS, which `SMTP_REQUIRE_TLS=true` (default) insists on; it never sends credentials over plaintext. Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM`.

## Rate limits

Counters live in PostgreSQL (`rate_limit_counters`, fixed windows, client keys stored as SHA-256 hashes), so limits hold across processes. Over the limit the API answers `429 RATE_LIMITED` with `Retry-After` and `details.retryAfterSeconds`. Set `TRUST_PROXY=true` behind a reverse proxy so the client IP is used, not the proxy's. `RATE_LIMIT_ENABLED=false` turns them off (load tests only).

| Endpoint                                                       | Limit                                               |
| -------------------------------------------------------------- | --------------------------------------------------- |
| `POST /auth/register`                                          | 10 per hour per IP                                  |
| `POST /auth/login`                                             | 10 per 15 min per IP + email, 100 per 15 min per IP |
| `POST /auth/forgot-password`, `/auth/resend-verification`      | 5 per hour per email, 20 per hour per IP            |
| `POST /auth/reset-password`, `/auth/verify-email`, invitations | 30 per 15 min per IP                                |
| `POST /auth/refresh`                                           | 120 per minute per IP                               |
| `POST /platform/mfa/verify`                                    | 30 per 15 min per IP (plus the MFA lockout)         |
| `POST /public/chat/sessions`                                   | 30 per 10 min per IP                                |
| `POST /public/chat/sessions/:id/messages`                      | 20 per minute per session, 60 per minute per IP     |
| Public chat history and stream                                 | 60 per minute per session                           |

## Production configuration

Startup validates the environment and refuses to run with `NODE_ENV=production` unless: `LLM_PROVIDER=openai-compatible` with key, base URL and model; `MAIL_PROVIDER=smtp` with `SMTP_HOST` and `MAIL_FROM`; `APP_PUBLIC_URL` is set; and `EXPOSE_DEV_TOKENS` is off. Payments (`PAYMENT_PROVIDER=fake`), telephony, WhatsApp, speech, calendar sync and embeddings remain simulated adapters.

## Authorization

- Tenant endpoints require a bearer access token (audience `tenant-api`) **and** the permission listed on each route (e.g. `services.manage`, `appointments.manage`). Permissions come from the member's role: `admin`/`business_owner` have all; `manager` all except billing, tenant settings and audit; `receptionist` read access plus CRM, conversations and appointments; `staff` read access plus conversation replies.
- Platform endpoints (`/api/v1/platform/...`) require a platform role token (audience `platform-api`) that has passed TOTP MFA for the session: call `POST /platform/mfa/setup` once, then `POST /platform/mfa/verify` with a code; use the `accessToken` it returns for other platform calls.
- Suspending a tenant, removing a member, or suspending a user takes effect on the next request. Open server-sent event streams re-check access every 15 seconds and end (with a `revoked` event) once it is withdrawn, and end (with an `expired` event) when the access token or public chat session that opened them expires; clients reconnect with a fresh one.
- Platform MFA allows 5 invalid codes, then locks verification for 15 minutes (`429 MFA_LOCKED`). Each TOTP code is accepted only once.
- Password-reset, email-verification and invitation tokens are returned in API responses only when `EXPOSE_DEV_TOKENS=true` (local development and tests; otherwise they are only emailed, see [Email](#email)). Startup fails if it is enabled with `NODE_ENV=production`.

## Generated API artifacts

Run `npm run openapi:generate` to create `docs/openapi.json`, or `npm run postman:generate` to create both the OpenAPI document and `docs/postman.collection.json`.

Important API paths include:

- `POST /api/v1/auth/register` and `POST /api/v1/auth/login`
- `GET /api/v1/questionnaires` and `PATCH /api/v1/questionnaires/versions/:id/answers` (send the current `revision`; `0` for the first save)
- `POST /api/v1/platform/questionnaires/templates/:code/versions` and `.../versions/:id/publish` (platform only)
- `POST /api/v1/staff`, `POST /api/v1/staff/invitations`, `PUT /api/v1/staff/:id/availability`
- `GET/POST /api/v1/ai-employees` and `POST /api/v1/ai-employees/:id/activate`
- `GET/POST /api/v1/knowledge/sources` and `GET /api/v1/knowledge/test-search?q=...`
- `GET /api/v1/appointments/availability?serviceId=&date=YYYY-MM-DD[&staffId=]` (slots in the business location's time zone)
- `POST /api/v1/appointments` and `PATCH /api/v1/appointments/:id/reschedule`
- `POST /api/v1/appointments/:id/reminders`
- `POST /api/v1/conversations/:id/handover` and `POST /api/v1/conversations/:id/return-to-ai`
- `GET /api/v1/platform/tenants/:id/export`

Appointment creation requires an `Idempotency-Key`. The booking and the stored response commit in one transaction: a retry with the same key and payload replays the original response, a different payload is `409 IDEMPOTENCY_KEY_REUSED`, and a retry while the first request is still running is `409 IDEMPOTENCY_IN_PROGRESS`. Public chat sessions use `x-public-key`; messages, history and the SSE stream use `x-chat-session-token` (the stream also accepts `?token=` for `EventSource`). Webhooks are signed with `x-webhook-signature: hex(HMAC-SHA256(WEBHOOK_SECRET, raw body))`.

## Tests

- `npm run format:check` / `npm run format` — Prettier (`.prettierrc.json`; migrations are excluded because they are append-only).
- `npm run lint` — ESLint with typescript-eslint (`eslint.config.mjs`).
- `npm run test:unit` — pure unit tests, no database needed.
- `npm run test:e2e` — drives the whole API against a real, migrated database. Set `TEST_DATABASE_URL` to the **runtime** role (the suite asserts it is not a superuser/BYPASSRLS, so RLS is genuinely exercised) and optionally `TEST_DATABASE_ADMIN_URL` (a superuser or `BYPASSRLS` role: the owner role cannot seed rows into tables with forced row-level security) to also cover the platform/MFA flows and the regression tests that backdate rows or simulate crashes. Without `TEST_DATABASE_URL` the suite is skipped.
- `npm test` runs both. Tests use Node's built-in test runner because `@nestjs/core` 12 is ESM-only and cannot be loaded by Jest's module sandbox (Jest is therefore not a dependency).
- `npm run test:live` — **opt-in, costs money, not part of `npm test`.** Reads `.env`; with `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL` it calls the real model (plain reply, tool call, Hindi), and with `TEST_DATABASE_URL` as well it runs whole chats through the API (book, cancel with confirmation, a prompt-injection attempt on another customer's appointment, a Hindi question). With `LIVE_SMTP_TO` (and the `SMTP_*` settings) it sends one real email. Only synthetic data is sent; transcripts are printed for review. Suites without their settings are skipped.
- `test/fixtures/smtp-test.*` is a self-signed certificate for `localhost` used only by the SMTP unit tests.

`package.json` pins two transitive dev-only packages through `overrides` (`minimatch` under `@nestjs/cli`, `esbuild` under `drizzle-kit`'s `@esbuild-kit/core-utils`) to versions without known advisories; `npm audit` reports 0 vulnerabilities.

## Migration and database checks

`npm run db:check` verifies PostgreSQL connectivity, reports PostgreSQL/pgvector versions, requires `btree_gist`, and reports whether migrations have been initialized. `npm run db:migrate` applies append-only migrations transactionally and rejects duplicate migration version prefixes before connecting. Both read `.env` when present.

The application defaults to deterministic mock LLM and embedding providers. Configure `LLM_PROVIDER=openai-compatible` or `EMBEDDING_PROVIDER=openai-compatible` only with explicit credentials and compatible endpoints; successful live provider calls are not implied by configuration alone.
