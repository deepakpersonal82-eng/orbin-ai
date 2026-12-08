# ORBIN AI Feature Implementation Status

## Verified implementation

- Core tenant/auth/business/knowledge/CRM/appointments/AI runtime modules.
- Agent task management and durable approval policies/requests/decisions.
- Safe outbox claim/process/acknowledgement with leases.
- Restricted approved-tool execution facade.
- Approval execution worker with task updates, audit events and notification outbox events.
- Connected Approval Center at `/approvals` with filters, details, history, approve/reject/cancel and reassign actions.
- Workflow foundation with tenant-scoped definitions, immutable versions, publish state, execution records, execution steps, idempotency and workflow APIs.
- Business categories drive behaviour as data: setup questionnaire, AI guardrails and guidance, starter kit (services, FAQs, policies); platform can change a business's category (migration 0054).
- Platform questionnaire editor: create templates, edit as draft versions, publish.
- Single source for fixed vocabularies (backend `src/meta/options.ts`, served by `GET /meta/options`); the web app has no copies of these lists.
- FAQ edit/delete, holiday rename/delete, customer tags; business FAQs and current policies feed the AI knowledge search.
- AI tasks page (create, move through stages, cancel); task attempts close when a task ends.

## Evidence

- Backend unit tests: 51/51 passed.
- PostgreSQL E2E tests: 44/44 passed on the separate test database (TEST_DATABASE_URL, migrate with npm run db:migrate:test).
- Frontend typecheck and lint: passed.
- Migrations through 0054 applied/audited.
- Browser checks (headless Chrome): every business and platform page loads with no console errors or failed requests.

## Remaining unverified or incomplete

- Multi-agent orchestration.
- Workflow engine and builder.
- Evaluation framework.
- Provider-side idempotency/reconciliation.
- Worker crash/recovery integration tests.
- High-volume load testing.
- Workflow execution: POST /workflows/:id/execute only records a queued execution; no worker runs it, so there is no workflow UI yet.
- AI employees do not pick up agent tasks automatically; task stages are moved by staff (or by approval execution).
- Workflow node execution, trigger scheduler, retry worker and conditional action runtime remain next implementation steps.
