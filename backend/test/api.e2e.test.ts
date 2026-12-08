/**
 * End-to-end tests against a real, migrated PostgreSQL database.
 *
 *   TEST_DATABASE_URL        runtime role: must NOT be superuser, table owner or BYPASSRLS (so RLS is really enforced)
 *   TEST_DATABASE_ADMIN_URL  owner/superuser connection, used only to seed a platform administrator
 *
 * Run with `npm run test:e2e` (Node's test runner). Skipped when TEST_DATABASE_URL is not set. Each run uses fresh random emails, so it can be repeated on the same database.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, scryptSync, createHmac } from 'node:crypto';
import { Client } from 'pg';
import { ServiceUnavailableException } from '@nestjs/common';
import { createServer } from 'node:http';
import { OpenAiCompatibleProvider } from '../src/infrastructure/providers/llm.provider';
import { AI_TOOL_NAMES } from '../src/ai-engine/tool-names';

/** Minimal Jest-style assertions on top of node:assert (Jest cannot load the ESM-only @nestjs/core 12). */
function expect(actual: any) {
  return {
    toBe: (expected: unknown) => assert.strictEqual(actual, expected),
    toEqual: (expected: unknown) => assert.deepStrictEqual(actual, expected),
    toMatchObject: (expected: Record<string, unknown>) =>
      assert.deepStrictEqual(Object.fromEntries(Object.keys(expected).map((k) => [k, actual?.[k]])), expected),
    toContain: (item: unknown) =>
      assert.ok(actual?.includes(item), `expected ${JSON.stringify(actual)} to contain ${JSON.stringify(item)}`),
    toHaveLength: (length: number) => assert.strictEqual(actual?.length, length, `expected length ${length}, got ${actual?.length}`),
    toBeTruthy: () => assert.ok(actual),
    toBeGreaterThan: (n: number) => assert.ok(actual > n, `expected ${actual} > ${n}`),
    toBeGreaterThanOrEqual: (n: number) => assert.ok(actual >= n, `expected ${actual} >= ${n}`),
    not: { toBe: (expected: unknown) => assert.notStrictEqual(actual, expected) },
  };
}

const RUNTIME_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL ?? process.env.DATABASE_ADMIN_URL;

const PASSWORD = 'Correct-Horse-42';
const WEBHOOK_SECRET = 'e2e-webhook-secret-with-at-least-32-chars';
const uid = randomBytes(4).toString('hex');

type Res = { status: number; body: any; headers: Record<string, unknown> };

describe(
  'ORBIN API end-to-end',
  { skip: (!RUNTIME_URL || !ADMIN_URL) && 'DATABASE_URL and DATABASE_ADMIN_URL are required', concurrency: false },
  () => {
    let app: any;
    let server: any;
    let totp: (secret: string, step?: number) => string;
    let worker: { process(): Promise<number> };
    let aiService: { reply: (...args: any[]) => Promise<any> };
    let appointmentsService: any;
    /** The in-memory mailer (MAIL_PROVIDER=mock): what the outbox worker delivered. */
    let mailer: { sent: Array<{ to: string; subject: string; text: string }>; send: (m: any) => Promise<void> };
    /** Runs SQL as the owner/superuser (TEST_DATABASE_ADMIN_URL), e.g. to backdate rows or simulate a crash. */
    const admin = async (sql: string, params: unknown[] = []) => {
      const client = new Client({ connectionString: ADMIN_URL });
      await client.connect();
      try {
        return await client.query(sql, params);
      } finally {
        await client.end();
      }
    };

    const call = async (
      method: string,
      url: string,
      opts: { token?: string; body?: unknown; headers?: Record<string, string>; ip?: string } = {},
    ): Promise<Res> => {
      const res = await server.inject({
        method,
        url: `/api/v1${url}`,
        // A fresh client address per request unless a test pins one, so only the rate-limit tests hit the limits.
        remoteAddress: opts.ip ?? `10.${randomBytes(3).join('.')}`,
        headers: { ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...(opts.headers ?? {}) },
        ...(opts.body === undefined ? {} : { payload: opts.body as any }),
      });
      let body: any = res.body;
      try {
        body = res.body ? JSON.parse(res.body) : undefined;
      } catch {
        /* non-JSON */
      }
      return { status: res.statusCode, body, headers: res.headers };
    };
    const expectStatus = (res: Res, status: number) => {
      if (res.status !== status) throw new Error(`expected HTTP ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
      return res.body;
    };
    const register = async (name: string) =>
      expectStatus(
        await call('POST', '/auth/register', {
          body: {
            businessName: name,
            businessCategory: 'salon',
            email: `${name.toLowerCase().replace(/\W+/g, '')}-${uid}@example.com`,
            phone: '+911234567890',
            address: '1 Main Street',
            password: PASSWORD,
          },
        }),
        201,
      );

    // Shared state across the ordered steps below.
    const s: Record<string, any> = {};

    before(async () => {
      Object.assign(process.env, {
        NODE_ENV: 'test',
        DATABASE_URL: RUNTIME_URL,
        JWT_ACCESS_SECRET: 'e2e-access-secret-that-is-long-enough-123',
        WEBHOOK_SECRET,
        JOBS_ENABLED: 'false',
        SWAGGER_ENABLED: 'false',
        LLM_PROVIDER: 'mock',
        EMBEDDING_PROVIDER: 'mock',
        EXPOSE_DEV_TOKENS: 'true',
      });
      // Loaded after the environment is set, because providers read process.env when constructed: a static import
      // would run before this block.
      /* eslint-disable @typescript-eslint/no-require-imports */
      const { NestFactory } = require('@nestjs/core');
      const { FastifyAdapter } = require('@nestjs/platform-fastify');
      const { AppModule } = require('../src/app.module');
      const { configureApp } = require('../src/app.setup');
      const { OutboxWorker } = require('../src/jobs/outbox.worker');
      totp = require('../src/platform/mfa.service').totp;
      app = await NestFactory.create(AppModule, new FastifyAdapter({ logger: false }), { logger: ['error'], rawBody: true });
      await configureApp(app);
      server = app.getHttpAdapter().getInstance();
      await server.ready();
      worker = app.get(OutboxWorker);
      aiService = app.get(require('../src/ai-engine/ai-engine.service').AiEngineService);
      appointmentsService = app.get(require('../src/appointments/appointments.service').AppointmentsService);
      /* eslint-enable @typescript-eslint/no-require-imports */
      mailer = app.get('MAILER');
    });

    after(async () => {
      await app?.close();
    });

    it('runs as a role that cannot bypass row-level security', async () => {
      const client = new Client({ connectionString: RUNTIME_URL });
      await client.connect();
      try {
        const role = (await client.query('select rolsuper, rolbypassrls from pg_roles where rolname = current_user')).rows[0];
        expect(role).toEqual({ rolsuper: false, rolbypassrls: false });
      } finally {
        await client.end();
      }
    });

    it('serves health and public categories', async () => {
      expect(expectStatus(await call('GET', '/health/live'), 200)).toEqual({ status: 'ok' });
      const categories = expectStatus(await call('GET', '/public/business-categories'), 200);
      expect(categories.map((c: any) => c.code)).toContain('salon');
    });

    it('registers businesses and validates registration input', async () => {
      s.a = await register(`Alpha Salon ${uid}`);
      s.b = await register(`Beta Salon ${uid}`);
      expect(s.a.accessToken).toBeTruthy();
      expect(s.a.tenantId).not.toBe(s.b.tenantId);
      expect(
        (
          await call('POST', '/auth/register', {
            body: {
              businessName: 'X',
              businessCategory: 'salon',
              email: `alphasalon${uid}-${uid}@example.com`,
              phone: '1',
              address: 'a',
              password: PASSWORD,
              tenantId: randomUUID(),
            },
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call('POST', '/auth/register', {
            body: {
              businessName: 'X',
              businessCategory: 'salon',
              email: `weak-${uid}@example.com`,
              phone: '1',
              address: 'a',
              password: 'short',
            },
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call('POST', '/auth/register', {
            body: {
              businessName: 'X',
              businessCategory: 'nope',
              email: `cat-${uid}@example.com`,
              phone: '1',
              address: 'a',
              password: PASSWORD,
            },
          })
        ).status,
      ).toBe(400);
      const dup = await call('POST', '/auth/register', {
        body: {
          businessName: 'Again',
          businessCategory: 'salon',
          email: `alphasalon${uid}-${uid}@example.com`,
          phone: '1',
          address: 'a',
          password: PASSWORD,
        },
      });
      expect(dup.status).toBe(409);
    });

    it('handles login, me, email verification, refresh rotation and reuse detection', async () => {
      const email = `alphasalon${uid}-${uid}@example.com`;
      expect((await call('POST', '/auth/login', { body: { email, password: 'Wrong-password-1' } })).status).toBe(401);
      const login = expectStatus(await call('POST', '/auth/login', { body: { email, password: PASSWORD } }), 200);
      const me = expectStatus(await call('GET', '/auth/me', { token: login.accessToken }), 200);
      expect(me).toMatchObject({ email, tenantId: s.a.tenantId, role: 'admin' });
      expect(me.permissions).toContain('services.manage');
      expectStatus(await call('POST', '/auth/verify-email', { body: { token: s.a.verificationToken } }), 200);
      expect((await call('POST', '/auth/verify-email', { body: { token: s.a.verificationToken } })).status).toBe(401);

      const rotated = expectStatus(await call('POST', '/auth/refresh', { body: { refreshToken: login.refreshToken } }), 200);
      expect(rotated.refreshToken).not.toBe(login.refreshToken);
      expect((await call('POST', '/auth/refresh', { body: { refreshToken: login.refreshToken } })).status).toBe(401);
      // Reuse revoked the whole family, including the newest token.
      expect((await call('POST', '/auth/refresh', { body: { refreshToken: rotated.refreshToken } })).status).toBe(401);
      expect((await call('GET', '/auth/me')).status).toBe(401);
      expect((await call('GET', '/auth/me', { token: 'a.b.c' })).status).toBe(401);
    });

    it('manages business setup with validation', async () => {
      const t = s.a.accessToken;
      expect(expectStatus(await call('GET', '/tenant', { token: t }), 200).id).toBe(s.a.tenantId);
      expect(
        expectStatus(
          await call('PATCH', '/tenant', { token: t, body: { name: `Alpha Salon Renamed ${uid}`, timezone: 'Asia/Kolkata' } }),
          200,
        ).name,
      ).toContain('Renamed');
      expect((await call('PATCH', '/tenant', { token: t, body: { timezone: 'Mars/Base' } })).status).toBe(400);
      expect((await call('POST', '/services', { token: t, body: { name: 'Cut' } })).status).toBe(400);
      s.service = expectStatus(
        await call('POST', '/services', { token: t, body: { name: 'Haircut', durationMin: 30, bufferMin: 0, priceMinor: 50000 } }),
        201,
      );
      expect(
        expectStatus(await call('PATCH', `/services/${s.service.id}`, { token: t, body: { priceMinor: 60000 } }), 200).price_minor,
      ).toBe(60000);
      expectStatus(
        await call('POST', '/faqs', { token: t, body: { question: 'Parking?', answer: 'Free parking behind the salon.' } }),
        201,
      );
      expect((await call('POST', '/faqs', { token: t, body: { question: 'No answer' } })).status).toBe(400);
      const hours = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, openTime: '09:00', closeTime: '17:00' }));
      expect(expectStatus(await call('PUT', '/hours', { token: t, body: { hours } }), 200)).toHaveLength(7);
      expect(expectStatus(await call('GET', '/appointments/settings', { token: t }), 200)).toMatchObject({
        enabled: true,
        slot_step_min: 30,
        advance_booking_days: 30,
        confirm_mode: 'auto',
      });
      expect(
        expectStatus(
          await call('PATCH', '/appointments/settings', {
            token: t,
            body: { slotStepMin: 15, advanceBookingDays: 90, confirmMode: 'manual' },
          }),
          200,
        ),
      ).toMatchObject({ slot_step_min: 15, advance_booking_days: 90, confirm_mode: 'manual' });
      expect((await call('PATCH', '/appointments/settings', { token: t, body: { confirmMode: 'invalid' } })).status).toBe(400);
      expect(
        (await call('PUT', '/hours', { token: t, body: { hours: [{ weekday: 1, openTime: '18:00', closeTime: '09:00' }] } })).status,
      ).toBe(400);
      const p1 = expectStatus(await call('PATCH', '/policies/cancellation', { token: t, body: { body: '24h notice' } }), 200);
      const p2 = expectStatus(await call('PATCH', '/policies/cancellation', { token: t, body: { body: '48h notice' } }), 200);
      expect([p1.version, p2.version]).toEqual([1, 2]);
      expectStatus(await call('POST', '/holidays', { token: t, body: { date: '2099-01-01', name: 'New Year' } }), 201);
      expect((await call('POST', '/holidays', { token: t, body: { date: '2099-01-01', name: 'Dup' } })).status).toBe(409);
      expect(expectStatus(await call('GET', '/tenant/onboarding', { token: t }), 200).checklist).toMatchObject({
        services: true,
        faqs: true,
        hours: true,
      });
    });

    it('isolates tenants from each other', async () => {
      const tb = s.b.accessToken;
      expect(expectStatus(await call('GET', '/services', { token: tb }), 200)).toEqual([]);
      expect((await call('PATCH', `/services/${s.service.id}`, { token: tb, body: { priceMinor: 1 } })).status).toBe(404);
      expect((await call('GET', '/services/not-a-uuid', { token: tb })).status).toBe(404);
      const client = new Client({ connectionString: RUNTIME_URL });
      await client.connect();
      try {
        // Without a tenant context the runtime role sees no tenant-owned rows at all (fail-closed).
        expect((await client.query('select count(*)::int n from services')).rows[0].n).toBe(0);
        await client.query('begin');
        await client.query("select set_config('app.tenant_id', $1, true)", [s.b.tenantId]);
        expect((await client.query('select count(*)::int n from services where id=$1', [s.service.id])).rows[0].n).toBe(0);
        await client.query('rollback');
      } finally {
        await client.end();
      }
    });

    it('manages staff, invitations and role permissions', async () => {
      const t = s.a.accessToken;
      s.staff = expectStatus(await call('POST', '/staff', { token: t, body: { displayName: 'Priya' } }), 201);
      expect(expectStatus(await call('GET', `/staff/${s.staff.id}/availability`, { token: t }), 200)).toEqual([]);
      expect(
        expectStatus(
          await call('PUT', `/staff/${s.staff.id}/availability`, {
            token: t,
            body: { hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startTime: '09:00', endTime: '17:00' })) },
          }),
          200,
        ),
      ).toHaveLength(7);
      expectStatus(
        await call('POST', `/staff/${s.staff.id}/time-off`, {
          token: t,
          body: { startsAt: '2099-02-01T00:00:00Z', endsAt: '2099-02-02T00:00:00Z' },
        }),
        201,
      );
      expect((await call('GET', `/staff/${s.staff.id}/availability`, { token: s.b.accessToken })).status).toBe(404);

      const invite = expectStatus(
        await call('POST', '/staff/invitations', { token: t, body: { email: `staffer-${uid}@example.com`, role: 'staff' } }),
        201,
      );
      expect((await call('POST', '/staff/invitations', { token: t, body: { email: 'x@example.com', role: 'owner' } })).status).toBe(400);
      const accepted = expectStatus(
        await call('POST', '/auth/invitations/accept', { body: { token: invite.invitationToken, password: PASSWORD } }),
        200,
      );
      expect(accepted.role).toBe('staff');
      expect((await call('POST', '/auth/invitations/accept', { body: { token: invite.invitationToken, password: PASSWORD } })).status).toBe(
        401,
      );
      s.staffToken = accepted.accessToken;
      expect((await call('GET', '/services', { token: s.staffToken })).status).toBe(200);
      expect((await call('POST', '/services', { token: s.staffToken, body: { name: 'X', durationMin: 30 } })).status).toBe(403);
      expect(
        (await call('POST', '/staff/invitations', { token: s.staffToken, body: { email: 'y@example.com', role: 'admin' } })).status,
      ).toBe(403);
      expect(expectStatus(await call('GET', '/staff', { token: t }), 200).map((x: any) => x.email)).toContain(`staffer-${uid}@example.com`);
    });

    const asAdmin = (sql: string, params: unknown[] = []) => admin(sql, params);

    it('requires per-session MFA for platform access and administers the platform', async () => {
      if (!ADMIN_URL) return;
      const admin = new Client({ connectionString: ADMIN_URL });
      await admin.connect();
      const email = `platform-${uid}@example.com`;
      try {
        const salt = randomBytes(16).toString('hex');
        const hash = `scrypt$${salt}$${scryptSync(PASSWORD, salt, 64).toString('hex')}`;
        const tenant = (await admin.query("insert into tenants(name,slug) values('ORBIN Platform',$1) returning id", [`platform-${uid}`]))
          .rows[0].id;
        const user = (await admin.query('insert into users(email,password_hash) values($1,$2) returning id', [email, hash])).rows[0].id;
        await admin.query("insert into memberships(tenant_id,user_id,role_id) select $1,$2,id from roles where code='super_admin'", [
          tenant,
          user,
        ]);
      } finally {
        await admin.end();
      }

      const login = expectStatus(await call('POST', '/auth/login', { body: { email, password: PASSWORD } }), 200);
      expect((await call('GET', '/tenant', { token: login.accessToken })).status).toBe(401); // platform audience only
      expect(expectStatus(await call('GET', '/auth/me', { token: login.accessToken }), 200).role).toBe('super_admin');
      expect(expectStatus(await call('GET', '/platform/tenants', { token: login.accessToken }), 403).error.code).toBe('MFA_REQUIRED');
      expect((await call('GET', '/platform/tenants', { token: s.a.accessToken })).status).toBe(401); // tenant token, wrong audience
      const setup = expectStatus(await call('POST', '/platform/mfa/setup', { token: login.accessToken }), 200);
      expect(
        (
          await call('POST', '/platform/mfa/verify', {
            token: login.accessToken,
            body: { code: '000000' === totp(setup.secret) ? '111111' : '000000' },
          })
        ).status,
      ).toBe(401);
      const verified = expectStatus(
        await call('POST', '/platform/mfa/verify', { token: login.accessToken, body: { code: totp(setup.secret) } }),
        200,
      );
      const pt = verified.accessToken;
      // A fresh login is not MFA-verified and may not re-enrol over an enabled authenticator.
      expect((await call('POST', '/platform/mfa/setup', { token: login.accessToken })).status).toBe(409);
      s.platformToken = pt;

      expect(expectStatus(await call('GET', '/platform/tenants', { token: pt }), 200).map((x: any) => x.id)).toContain(s.a.tenantId);
      const sections = [
        {
          title: 'Basics',
          questions: [
            { key: 'about', required: true },
            { key: 'instagram', required: false },
          ],
        },
      ];
      // The questionnaire a business sees depends on its category. A salon gets the salon template...
      expect(expectStatus(await call('GET', '/questionnaires', { token: s.a.accessToken }), 200).code).toBe('beauty_setup');
      // ...so move this business to a category of its own with its own template, leaving the shared templates untouched.
      const templateCode = `e2e_${uid}_setup`;
      await asAdmin("insert into questionnaire_templates(code,name) values($1,'E2E setup questionnaire')", [templateCode]);
      const category = expectStatus(
        await call('POST', '/platform/categories', {
          token: pt,
          body: { code: `e2e_${uid}`, label: `E2E ${uid}`, active: false, questionnaireCode: templateCode },
        }),
        201,
      );
      expect(category.questionnaire_code).toBe(templateCode);
      expectStatus(
        await call('POST', `/platform/tenants/${s.a.tenantId}/category`, { token: pt, body: { categoryCode: `e2e_${uid}` } }),
        200,
      );
      // No published version yet: the business falls back to the default questionnaire.
      expect(expectStatus(await call('GET', '/questionnaires', { token: s.a.accessToken }), 200).code).toBe('business_setup');
      expect(
        (
          await call('POST', `/platform/questionnaires/templates/${templateCode}/versions`, {
            token: pt,
            body: { sections: [{ questions: [{ key: 'a' }, { key: 'a' }] }] },
          })
        ).status,
      ).toBe(400);
      const version = expectStatus(
        await call('POST', `/platform/questionnaires/templates/${templateCode}/versions`, { token: pt, body: { sections } }),
        201,
      );
      expectStatus(await call('POST', `/platform/questionnaires/versions/${version.id}/publish`, { token: pt }), 201);
      expect((await call('POST', `/platform/questionnaires/versions/${version.id}/publish`, { token: pt })).status).toBe(409);
      s.questionnaireVersion = version.id;

      const suspended = expectStatus(await call('POST', `/platform/tenants/${s.b.tenantId}/suspend`, { token: pt }), 200);
      expect(suspended.status).toBe('suspended');
      expect((await call('GET', '/tenant', { token: s.b.accessToken })).status).toBe(403);
      expectStatus(await call('POST', `/platform/tenants/${s.b.tenantId}/reactivate`, { token: pt }), 200);
      expect((await call('GET', '/tenant', { token: s.b.accessToken })).status).toBe(200);
      expect(expectStatus(await call('GET', `/platform/tenants/${s.a.tenantId}/usage`, { token: pt }), 200).users).toBe(2);
      const exported = expectStatus(await call('GET', `/platform/tenants/${s.a.tenantId}/export`, { token: pt }), 200);
      expect(exported).toMatchObject({ status: 'approved', tenant_id: s.a.tenantId });
      const request = expectStatus(
        await call('POST', '/platform/privacy-requests', { token: pt, body: { tenantId: s.b.tenantId, type: 'export' } }),
        201,
      );
      expect(
        (await call('POST', '/platform/privacy-requests', { token: pt, body: { tenantId: s.b.tenantId, type: 'export' } })).status,
      ).toBe(409);
      expect(
        expectStatus(
          await call('POST', `/platform/privacy-requests/${request.id}/decision`, { token: pt, body: { status: 'approved' } }),
          200,
        ).status,
      ).toBe('approved');
      // Approving an export queues its generation (it used to only record the decision).
      const auditDb = new Client({ connectionString: ADMIN_URL });
      await auditDb.connect();
      const queued = await auditDb.query(
        "select count(*)::int n from outbox_events where event_type='privacy.export.requested' and payload->>'requestId'=$1",
        [request.id],
      );
      await auditDb.end();
      expect(queued.rows[0].n).toBe(1);
      await worker.process();
      expect(expectStatus(await call('GET', `/platform/privacy-requests/${request.id}/status`, { token: pt }), 200).status).toBe(
        'completed',
      );
      const file = await call('GET', `/platform/privacy-requests/${request.id}/download`, { token: pt });
      expect(file.status).toBe(200);
    });

    it('runs the questionnaire lifecycle with optimistic revisions', async () => {
      if (!s.questionnaireVersion) return;
      const t = s.a.accessToken,
        v = s.questionnaireVersion;
      expect(expectStatus(await call('GET', '/questionnaires', { token: t }), 200).version_id).toBe(v);
      expect((await call('POST', '/questionnaires/templates/business_setup/versions', { token: t, body: { sections: [] } })).status).toBe(
        404,
      );
      const first = expectStatus(
        await call('PATCH', `/questionnaires/versions/${v}/answers`, { token: t, body: { answers: { instagram: '@alpha' }, revision: 0 } }),
        200,
      );
      expect(first.revision).toBe(1);
      expect((await call('PATCH', `/questionnaires/versions/${v}/answers`, { token: t, body: { answers: {}, revision: 0 } })).status).toBe(
        409,
      );
      expect(expectStatus(await call('POST', `/questionnaires/versions/${v}/submit`, { token: t }), 409).error.details.missing).toEqual([
        'about',
      ]);
      expectStatus(
        await call('PATCH', `/questionnaires/versions/${v}/answers/about`, { token: t, body: { value: 'Family salon', revision: 1 } }),
        200,
      );
      expect(expectStatus(await call('GET', `/questionnaires/versions/${v}/progress`, { token: t }), 200).percentage).toBe(100);
      expectStatus(await call('POST', `/questionnaires/versions/${v}/submit`, { token: t }), 201);
      expectStatus(await call('POST', `/questionnaires/versions/${v}/approve`, { token: t }), 201);
      expect((await call('PATCH', `/questionnaires/versions/${v}/answers`, { token: t, body: { answers: {}, revision: 2 } })).status).toBe(
        409,
      );
    });

    it('configures, publishes, activates and tests an AI employee with knowledge citations', async () => {
      const t = s.a.accessToken;
      const [employee] = expectStatus(await call('GET', '/ai-employees', { token: t }), 200);
      s.employee = employee;
      expect(employee.status).toBe('not_configured');
      expect(expectStatus(await call('POST', `/ai-employees/${employee.id}/activate`, { token: t }), 409).error.code).toBe(
        'AI_CONFIGURATION_INCOMPLETE',
      );
      expectStatus(
        await call('PUT', `/ai-employees/${employee.id}/config`, { token: t, body: { persona: 'Warm receptionist', tone: 'friendly' } }),
        200,
      );
      const second = expectStatus(
        await call('PUT', `/ai-employees/${employee.id}/config`, {
          token: t,
          body: {
            responseStyle: 'concise',
            welcomeMessage: 'Hi!',
            instructions: 'Help with bookings',
            allowedTools: ['handover_to_human'],
          },
        }),
        200,
      );
      expect(second.persona).toBe('Warm receptionist'); // earlier draft changes are kept
      expect((await call('PUT', `/ai-employees/${employee.id}/config`, { token: t, body: { allowedTools: ['rm_rf'] } })).status).toBe(400);
      const progress = expectStatus(await call('GET', `/ai-employees/${employee.id}/setup-progress`, { token: t }), 200);
      expect(progress).toMatchObject({ canTest: true, canActivate: false, missingFields: ['approved_knowledge'] });
      expectStatus(await call('POST', `/ai-employees/${employee.id}/publish`, { token: t }), 200);
      expect((await call('POST', `/ai-employees/${employee.id}/resume`, { token: t })).status).toBe(409);

      const longToken = 'x'.repeat(3000);
      const source = expectStatus(
        await call('POST', '/knowledge/sources', {
          token: t,
          body: { title: 'Prices', content: `Haircut costs 600 rupees. ${longToken} Beard trim costs 300 rupees.` },
        }),
        201,
      );
      expect(source.chunkCount).toBeGreaterThanOrEqual(3);
      expect(expectStatus(await call('GET', '/knowledge/test-search?q=haircut', { token: t }), 200)[0].content).toContain('600');
      expect(expectStatus(await call('GET', '/knowledge/test-search?q=100%25', { token: t }), 200)).toEqual([]);
      expect(expectStatus(await call('GET', '/knowledge/test-search?q=haircut', { token: s.b.accessToken }), 200)).toEqual([]);

      expect(expectStatus(await call('POST', `/ai-employees/${employee.id}/activate`, { token: t }), 200).status).toBe('active');
      const reply = expectStatus(
        await call('POST', `/ai-employees/${employee.id}/test`, { token: t, body: { message: 'How much is a haircut?' } }),
        200,
      );
      expect(reply).toMatchObject({ simulated: true, provider: 'mock' });
      expect(reply.citations[0].label).toBe('Prices');
      expect((await call('POST', `/ai-employees/${employee.id}/test`, { token: s.b.accessToken, body: { message: 'hi' } })).status).toBe(
        404,
      );
      expect(expectStatus(await call('POST', `/ai-employees/${employee.id}/pause`, { token: t }), 200).status).toBe('paused');
      expect(expectStatus(await call('POST', `/ai-employees/${employee.id}/resume`, { token: t }), 200).status).toBe('active');
    });

    it('runs public chat with sessions, AI replies, human takeover fencing and an authenticated stream', async () => {
      const t = s.a.accessToken;
      const config = expectStatus(
        await call('POST', '/public/chat/config', { token: t, body: { allowedDomains: ['https://alpha.example'] } }),
        201,
      );
      expect(
        (
          await call('POST', '/public/chat/sessions', {
            body: { tenantId: s.a.tenantId },
            headers: { 'x-public-key': config.publicKey, origin: 'https://evil.example' },
          })
        ).status,
      ).toBe(401);
      expect(
        (
          await call('POST', '/public/chat/sessions', {
            body: { tenantId: s.a.tenantId },
            headers: { 'x-public-key': 'wrong', origin: 'https://alpha.example' },
          })
        ).status,
      ).toBe(401);
      const session = expectStatus(
        await call('POST', '/public/chat/sessions', {
          body: { tenantId: s.a.tenantId },
          headers: { 'x-public-key': config.publicKey, origin: 'https://alpha.example' },
        }),
        201,
      );
      const headers = { 'x-chat-session-token': session.sessionToken };
      const reply = expectStatus(
        await call('POST', `/public/chat/sessions/${session.sessionId}/messages`, { body: { text: 'What does a haircut cost?' }, headers }),
        201,
      );
      expect(reply.simulated).toBe(true);
      expect(
        (
          await call('POST', `/public/chat/sessions/${session.sessionId}/messages`, {
            body: { text: 'hi' },
            headers: { 'x-chat-session-token': 'bad' },
          })
        ).status,
      ).toBe(401);
      expect(
        (await call('GET', `/public/chat/sessions/${session.sessionId}/stream`, { headers: { 'x-tenant-id': s.a.tenantId } })).status,
      ).toBe(401);

      const [conversation] = expectStatus(await call('GET', '/conversations', { token: t }), 200);
      expectStatus(
        await call('POST', `/conversations/${conversation.id}/messages`, { token: s.staffToken, body: { text: 'Hi, Priya here.' } }),
        201,
      );
      expect(
        expectStatus(await call('POST', `/public/chat/sessions/${session.sessionId}/messages`, { body: { text: 'Thanks' }, headers }), 201)
          .handover,
      ).toBe(true);
      expectStatus(await call('POST', `/conversations/${conversation.id}/return-to-ai`, { token: t }), 200);
      expect(
        expectStatus(
          await call('POST', `/public/chat/sessions/${session.sessionId}/messages`, { body: { text: 'Can I talk to a human?' }, headers }),
          201,
        ).handover,
      ).toBe(true);
      expect(
        expectStatus(await call('GET', `/conversations/${conversation.id}/messages`, { token: t }), 200).map((m: any) => m.role),
      ).toEqual(['customer', 'ai', 'staff', 'customer', 'customer', 'ai']);
      const history = expectStatus(await call('GET', `/public/chat/sessions/${session.sessionId}/history`, { headers }), 200);
      expect(history).toHaveLength(6);
    });

    it('books appointments with idempotency, conflicts, transitions and reminders', async () => {
      const t = s.a.accessToken;
      const day = new Date(Date.now() + 7 * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const slots = expectStatus(
        await call('GET', `/appointments/availability?serviceId=${s.service.id}&date=${day}&staffId=${s.staff.id}`, { token: t }),
        200,
      );
      expect(slots).toHaveLength(31); // settings were changed to 15-minute steps in the setup test
      expect(slots[0].startsAt).toBe(new Date(`${day}T09:00:00+05:30`).toISOString());
      expect((await call('GET', `/appointments/availability?serviceId=${s.service.id}&date=nope`, { token: t })).status).toBe(400);

      const customer = expectStatus(
        await call('POST', '/customers', { token: t, body: { name: 'Ravi', email: `ravi-${uid}@example.com` } }),
        201,
      );
      const foreignCustomer = expectStatus(await call('POST', '/customers', { token: s.b.accessToken, body: { name: 'Other' } }), 201);
      const booking = { serviceId: s.service.id, staffId: s.staff.id, customerId: customer.id, startsAt: slots[0].startsAt };
      expect((await call('POST', '/appointments', { token: t, body: booking })).status).toBe(400); // missing Idempotency-Key
      const key = `book-${uid}`;
      const created = expectStatus(
        await call('POST', '/appointments', { token: t, body: booking, headers: { 'idempotency-key': key } }),
        201,
      );
      expect(created.ends_at).toBeTruthy();
      expect(
        expectStatus(await call('POST', '/appointments', { token: t, body: booking, headers: { 'idempotency-key': key } }), 201).id,
      ).toBe(created.id);
      expect(
        (await call('POST', '/appointments', { token: t, body: { ...booking, notes: 'changed' }, headers: { 'idempotency-key': key } }))
          .status,
      ).toBe(409);
      expect(
        expectStatus(await call('POST', '/appointments', { token: t, body: booking, headers: { 'idempotency-key': `${key}-2` } }), 409)
          .error.code,
      ).toBe('SLOT_UNAVAILABLE');
      // A failed attempt releases its key, so the same key can be retried with a corrected payload.
      expect(
        (
          await call('POST', '/appointments', {
            token: t,
            body: { ...booking, customerId: foreignCustomer.id },
            headers: { 'idempotency-key': `${key}-3` },
          })
        ).status,
      ).toBe(404);
      expectStatus(
        await call('POST', '/appointments', {
          token: t,
          body: { ...booking, startsAt: slots[2].startsAt },
          headers: { 'idempotency-key': `${key}-3` },
        }),
        201,
      );
      expect(
        (
          await call('POST', '/appointments', {
            token: t,
            body: { ...booking, startsAt: '2099-02-01T10:00:00Z' },
            headers: { 'idempotency-key': `${key}-4` },
          })
        ).status,
      ).toBe(409); // time off
      const after = expectStatus(
        await call('GET', `/appointments/availability?serviceId=${s.service.id}&date=${day}&staffId=${s.staff.id}`, { token: t }),
        200,
      );
      // Two 30-minute bookings consume two 15-minute slot pairs from the 31-slot day.
      expect(after).toHaveLength(27);

      expect((await call('PATCH', `/appointments/${created.id}/status`, { token: t, body: { status: 'requested' } })).status).toBe(409);
      expect((await call('PATCH', `/appointments/${randomUUID()}/status`, { token: t, body: { status: 'cancelled' } })).status).toBe(404);
      const moved = expectStatus(
        await call('PATCH', `/appointments/${created.id}/reschedule`, {
          token: t,
          body: { startsAt: slots[6].startsAt, endsAt: slots[6].endsAt },
        }),
        200,
      );
      expect(moved.starts_at).toBeTruthy();
      const remindAt = new Date(Date.parse(slots[6].startsAt) - 3600000).toISOString();
      expectStatus(await call('POST', `/appointments/${created.id}/reminders`, { token: t, body: { channel: 'email', remindAt } }), 201);
      expect((await call('POST', `/appointments/${created.id}/reminders`, { token: t, body: { channel: 'email', remindAt } })).status).toBe(
        409,
      );
      await worker.process();
      expect(expectStatus(await call('GET', `/appointments/${created.id}/reminders`, { token: t }), 200)[0].status).toBe('scheduled'); // not due yet
      if (ADMIN_URL) {
        // Make the reminder due, then let the worker deliver it (simulated).
        const admin = new Client({ connectionString: ADMIN_URL });
        await admin.connect();
        try {
          await admin.query("update outbox_events set available_at=now() where payload->>'appointmentId'=$1", [created.id]);
        } finally {
          await admin.end();
        }
        expect(await worker.process()).toBeGreaterThanOrEqual(1);
        expect(expectStatus(await call('GET', `/appointments/${created.id}/reminders`, { token: t }), 200)[0].status).toBe('sent');
        const second = expectStatus(
          await call('POST', `/appointments/${created.id}/reminders`, { token: t, body: { channel: 'sms', remindAt } }),
          201,
        );
        s.pendingReminder = second.id;
      }
      expectStatus(await call('PATCH', `/appointments/${created.id}/status`, { token: t, body: { status: 'cancelled' } }), 200);
      if (s.pendingReminder)
        expect(
          expectStatus(await call('GET', `/appointments/${created.id}/reminders`, { token: t }), 200).find(
            (r: any) => r.id === s.pendingReminder,
          ).status,
        ).toBe('cancelled');
      expect(
        expectStatus(await call('GET', `/appointments/${created.id}/events`, { token: t }), 200).map((e: any) => e.event_type),
      ).toEqual(['created', 'rescheduled', 'cancelled']);
      expect((await call('GET', `/appointments/${created.id}/events`, { token: s.b.accessToken })).status).toBe(404);
    });

    it('manages CRM records without cross-tenant references', async () => {
      const t = s.a.accessToken;
      expectStatus(await call('POST', '/customers', { token: s.b.accessToken, body: { name: 'Foreign customer' } }), 201);
      const foreign = expectStatus(await call('GET', '/customers', { token: s.b.accessToken }), 200)[0];
      expect((await call('POST', '/leads', { token: t, body: { customerId: foreign.id } })).status).toBe(404);
      const lead = expectStatus(await call('POST', '/leads', { token: t, body: { request: 'Bridal package' } }), 201);
      expect(expectStatus(await call('PATCH', `/leads/${lead.id}/stage`, { token: t, body: { stage: 'qualified' } }), 200).stage).toBe(
        'qualified',
      );
      expect((await call('GET', '/leads?stage=bogus', { token: t })).status).toBe(400);
      expect((await call('GET', `/customers/${foreign.id}`, { token: t })).status).toBe(404);
    });

    it('handles fake billing, analytics, audit and notifications', async () => {
      const t = s.a.accessToken;
      expect(expectStatus(await call('GET', '/plans', { token: t }), 200).length).toBeGreaterThan(0);
      expect(expectStatus(await call('POST', '/subscription/plan', { token: t, body: { planCode: 'starter' } }), 200).simulated).toBe(true);
      expect((await call('POST', '/subscription/plan', { token: t, body: { planCode: 'starter' } })).status).toBe(409);
      const [invoice] = expectStatus(await call('GET', '/invoices', { token: t }), 200);
      expectStatus(await call('POST', `/invoices/${invoice.id}/refund`, { token: t }), 200);
      expect((await call('POST', `/invoices/${invoice.id}/refund`, { token: t })).status).toBe(409);
      expect((await call('GET', '/subscription', { token: s.staffToken })).status).toBe(403);
      const limits = expectStatus(await call('GET', '/subscription/limits', { token: t }), 200);
      expect(limits[0]).toMatchObject({ metric: 'ai_test_runs' });
      const employees = expectStatus(await call('GET', '/ai-employees', { token: t }), 200);
      const aiLimit = limits.find((l: any) => l.metric === 'ai_employees');
      assert.ok(aiLimit, 'the starter plan defines an ai_employees limit');
      expect(aiLimit.used).toBe(employees.length);
      expect(aiLimit.remaining).toBe(Math.max(aiLimit.limit_value - employees.length, 0));

      const overview = expectStatus(await call('GET', '/analytics/overview', { token: t }), 200);
      expect(overview.conversations).toBe(1);
      expect((await call('GET', '/analytics/overview?from=garbage', { token: t })).status).toBe(400);
      expect((await call('GET', '/analytics/trends?from=2000-01-01T00:00:00Z', { token: t })).status).toBe(400);
      expect(expectStatus(await call('GET', '/analytics/trends', { token: t }), 200).length).toBeGreaterThanOrEqual(30);
      expect(expectStatus(await call('GET', '/audit-logs?limit=abc', { token: t }), 200).length).toBeGreaterThan(0);
      const unread = expectStatus(await call('GET', '/notifications/unread-count', { token: t }), 200);
      expect(unread.count).toBeGreaterThan(0);
      expectStatus(await call('POST', '/notifications/read', { token: t }), 200);
      expect(expectStatus(await call('GET', '/notifications/unread-count', { token: t }), 200)).toEqual({ count: 0 });
    });

    it('verifies webhook signatures over the raw body and deduplicates events', async () => {
      const raw = `{"eventId":"evt-${uid}",   "type":"payment.succeeded","timestamp":${Math.floor(Date.now() / 1000)}}`;
      const signature = createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex');
      const headers = { 'content-type': 'application/json', 'x-webhook-signature': signature };
      expect(expectStatus(await call('POST', '/webhooks/fakepay', { body: raw, headers }), 200)).toMatchObject({
        accepted: true,
        duplicate: false,
      });
      expect(expectStatus(await call('POST', '/webhooks/fakepay', { body: raw, headers }), 200).duplicate).toBe(true);
      expect(
        (await call('POST', '/webhooks/fakepay', { body: raw, headers: { ...headers, 'x-webhook-signature': '0'.repeat(64) } })).status,
      ).toBe(401);
    });

    it('revokes sessions on password change and blocks reuse of the old password', async () => {
      const email = `betasalon${uid}-${uid}@example.com`;
      const login = expectStatus(await call('POST', '/auth/login', { body: { email, password: PASSWORD } }), 200);
      expect(
        (
          await call('POST', '/auth/change-password', {
            token: login.accessToken,
            body: { currentPassword: PASSWORD, newPassword: 'short' },
          })
        ).status,
      ).toBe(400);
      expectStatus(
        await call('POST', '/auth/change-password', {
          token: login.accessToken,
          body: { currentPassword: PASSWORD, newPassword: 'Another-Secret-77' },
        }),
        200,
      );
      expect((await call('POST', '/auth/refresh', { body: { refreshToken: login.refreshToken } })).status).toBe(401);
      expect((await call('POST', '/auth/login', { body: { email, password: PASSWORD } })).status).toBe(401);
      const forgot = expectStatus(await call('POST', '/auth/forgot-password', { body: { email } }), 200);
      expect(expectStatus(await call('POST', '/auth/forgot-password', { body: { email: `nobody-${uid}@example.com` } }), 200)).toEqual({
        success: true,
      });
      expectStatus(await call('POST', '/auth/reset-password', { body: { token: forgot.token, password: PASSWORD } }), 200);
      expect((await call('POST', '/auth/reset-password', { body: { token: forgot.token, password: PASSWORD } })).status).toBe(401);
      expectStatus(await call('POST', '/auth/login', { body: { email, password: PASSWORD } }), 200);
    });

    // ---- Regression tests for the review fixes -------------------------------------------------------------------

    it('rejects replayed MFA codes and locks verification after repeated failures', async () => {
      if (!ADMIN_URL) return;
      const email = `platform-lock-${uid}@example.com`;
      const salt = randomBytes(16).toString('hex');
      const tenant = (await admin("insert into tenants(name,slug) values('ORBIN Platform 2',$1) returning id", [`platform2-${uid}`]))
        .rows[0].id;
      const user = (
        await admin('insert into users(email,password_hash) values($1,$2) returning id', [
          email,
          `scrypt$${salt}$${scryptSync(PASSWORD, salt, 64).toString('hex')}`,
        ])
      ).rows[0].id;
      await admin("insert into memberships(tenant_id,user_id,role_id) select $1,$2,id from roles where code='super_admin'", [tenant, user]);
      const token = expectStatus(await call('POST', '/auth/login', { body: { email, password: PASSWORD } }), 200).accessToken;
      const { secret } = expectStatus(await call('POST', '/platform/mfa/setup', { token }), 200);
      const code = totp(secret);
      expectStatus(await call('POST', '/platform/mfa/verify', { token, body: { code } }), 200);
      // The same code again (still inside its 30 s window) is a replay.
      expect((await call('POST', '/platform/mfa/verify', { token, body: { code } })).status).toBe(401);
      const wrong = (step: number) => {
        const c = String((Number(totp(secret, step)) + 1) % 1000000).padStart(6, '0');
        return c;
      };
      const now = Math.floor(Date.now() / 30000);
      for (let i = 0; i < 4; i++)
        expect((await call('POST', '/platform/mfa/verify', { token, body: { code: wrong(now) } })).status).toBe(401);
      // 1 replay + 4 wrong = 5 failures: locked, even for a valid unused code.
      const fresh = totp(secret, now + 1);
      expect(expectStatus(await call('POST', '/platform/mfa/verify', { token, body: { code: fresh } }), 429).error.code).toBe('MFA_LOCKED');
      expect(
        (await admin('select failed_attempts, locked_until > now() locked from platform_mfa where user_id=$1', [user])).rows[0],
      ).toEqual({ failed_attempts: 0, locked: true });
      // Once the lock expires a valid code works again and resets the counters.
      await admin("update platform_mfa set locked_until=now()-interval '1 second' where user_id=$1", [user]);
      expectStatus(await call('POST', '/platform/mfa/verify', { token, body: { code: fresh } }), 200);
      expect((await admin('select failed_attempts, locked_until from platform_mfa where user_id=$1', [user])).rows[0]).toEqual({
        failed_attempts: 0,
        locked_until: null,
      });
    });

    it('does not deliver an AI reply after staff took over while it was being generated', async () => {
      if (!ADMIN_URL) return;
      const t = s.a.accessToken;
      const { publicKey } = expectStatus(await call('POST', '/public/chat/config', { token: t, body: { allowedDomains: [] } }), 201);
      const session = expectStatus(
        await call('POST', '/public/chat/sessions', { body: { tenantId: s.a.tenantId }, headers: { 'x-public-key': publicKey } }),
        201,
      );
      const conversationId =
        (await admin('select conversation_id from chat_sessions where id=$1', [session.sessionId])).rows[0]?.conversation_id ??
        expectStatus(await call('GET', '/conversations', { token: t }), 200)[0].id;
      const original = aiService.reply;
      aiService.reply = async (...args: any[]) => {
        const result = await original.apply(aiService, args);
        // Staff replies (taking the conversation over) while the AI is still "generating" a handover answer.
        expectStatus(
          await call('POST', `/conversations/${conversationId}/messages`, { token: s.staffToken, body: { text: 'Staff here.' } }),
          201,
        );
        return { ...result, text: 'LATE-AI-REPLY', handover: true };
      };
      try {
        const res = expectStatus(
          await call('POST', `/public/chat/sessions/${session.sessionId}/messages`, {
            body: { text: 'Hello?' },
            headers: { 'x-chat-session-token': session.sessionToken },
          }),
          201,
        );
        expect(res.handover).toBe(true);
      } finally {
        aiService.reply = original;
      }
      const messages = expectStatus(await call('GET', `/conversations/${conversationId}/messages`, { token: t }), 200);
      expect(messages.map((m: any) => m.role)).toEqual(['customer', 'staff']);
      s.chat = { publicKey };
    });

    it('counts plan usage per calendar month and hands public chat to staff when the quota is used up', async () => {
      if (!ADMIN_URL) return;
      const t = s.a.accessToken;
      const before = expectStatus(await call('GET', '/subscription/limits', { token: t }), 200)[0];
      // Usage from last month must not count against this month's limit.
      await admin(
        "insert into usage_events(tenant_id,event_type,quantity,created_at) values($1,'ai_test_run',500,date_trunc('month',now(),'UTC')-interval '1 day')",
        [s.a.tenantId],
      );
      const unchanged = expectStatus(await call('GET', '/subscription/limits', { token: t }), 200)[0];
      expect(unchanged.used).toBe(before.used);
      expectStatus(await call('POST', `/ai-employees/${s.employee.id}/test`, { token: t, body: { message: 'hi' } }), 200);
      // Use up the rest of this month's quota.
      await admin("insert into usage_events(tenant_id,event_type,quantity) values($1,'ai_test_run',$2)", [
        s.a.tenantId,
        before.limit_value,
      ]);
      expect(
        expectStatus(await call('POST', `/ai-employees/${s.employee.id}/test`, { token: t, body: { message: 'hi' } }), 409).error.code,
      ).toBe('USAGE_LIMIT_EXCEEDED');
      const session = expectStatus(
        await call('POST', '/public/chat/sessions', { body: { tenantId: s.a.tenantId }, headers: { 'x-public-key': s.chat.publicKey } }),
        201,
      );
      const res = expectStatus(
        await call('POST', `/public/chat/sessions/${session.sessionId}/messages`, {
          body: { text: 'Are you open?' },
          headers: { 'x-chat-session-token': session.sessionToken },
        }),
        201,
      );
      expect(res.handover).toBe(true);
      const conversation = (
        await admin('select c.status from chat_sessions s join conversations c on c.id=s.conversation_id where s.id=$1', [
          session.sessionId,
        ])
      ).rows[0];
      expect(conversation.status).toBe('human_handover');
    });

    it('rejects rescheduling into the past and cancels reminders that would fire after the new start', async () => {
      const t = s.a.accessToken;
      const appt = expectStatus(
        await call('POST', '/appointments', {
          token: t,
          headers: { 'idempotency-key': `resched-${uid}` },
          body: { serviceId: s.service.id, staffId: s.staff.id, startsAt: '2099-03-10T10:00:00Z' },
        }),
        201,
      );
      const early = expectStatus(
        await call('POST', `/appointments/${appt.id}/reminders`, { token: t, body: { channel: 'sms', remindAt: '2099-03-08T10:00:00Z' } }),
        201,
      );
      const late = expectStatus(
        await call('POST', `/appointments/${appt.id}/reminders`, {
          token: t,
          body: { channel: 'email', remindAt: '2099-03-10T08:00:00Z' },
        }),
        201,
      );
      expect(
        (
          await call('PATCH', `/appointments/${appt.id}/reschedule`, {
            token: t,
            body: { startsAt: '2020-01-01T10:00:00Z', endsAt: '2020-01-01T10:30:00Z' },
          })
        ).status,
      ).toBe(400);
      expectStatus(
        await call('PATCH', `/appointments/${appt.id}/reschedule`, {
          token: t,
          body: { startsAt: '2099-03-09T10:00:00Z', endsAt: '2099-03-09T10:30:00Z' },
        }),
        200,
      );
      const reminders = expectStatus(await call('GET', `/appointments/${appt.id}/reminders`, { token: t }), 200);
      expect(reminders.find((r: any) => r.id === early.id).status).toBe('scheduled');
      expect(reminders.find((r: any) => r.id === late.id).status).toBe('cancelled');
    });

    it('commits an idempotent booking atomically with its key: crashes leave nothing behind, concurrent retries wait', async () => {
      if (!ADMIN_URL) return;
      const t = s.a.accessToken;
      const appointments = appointmentsService;
      const countAt = async (startsAt: string) =>
        Number(
          (await admin('select count(*)::int n from appointments where tenant_id=$1 and starts_at=$2', [s.a.tenantId, startsAt])).rows[0].n,
        );

      // (a) The booking succeeds but the request dies before its response is stored: both must roll back together,
      //     so a retry books exactly once instead of being blocked or creating a duplicate.
      const crashBody = { serviceId: s.service.id, startsAt: '2099-04-01T10:00:00Z' };
      const original = appointments.create;
      appointments.create = async (...args: any[]) => {
        await original.apply(appointments, args);
        throw new Error('simulated crash after the booking was written');
      };
      try {
        expect(
          (await call('POST', '/appointments', { token: t, body: crashBody, headers: { 'idempotency-key': `crash-${uid}` } })).status,
        ).toBe(500);
      } finally {
        appointments.create = original;
      }
      expect(await countAt(crashBody.startsAt)).toBe(0);
      const booked = expectStatus(
        await call('POST', '/appointments', { token: t, body: crashBody, headers: { 'idempotency-key': `crash-${uid}` } }),
        201,
      );
      expect(
        expectStatus(
          await call('POST', '/appointments', { token: t, body: crashBody, headers: { 'idempotency-key': `crash-${uid}` } }),
          201,
        ).id,
      ).toBe(booked.id);
      expect(await countAt(crashBody.startsAt)).toBe(1);

      // (b) While another transaction holds the same key uncommitted, a retry waits (lock_timeout) and is told to retry.
      const busyBody = { serviceId: s.service.id, startsAt: '2099-04-02T10:00:00Z' };
      const holder = new Client({ connectionString: ADMIN_URL });
      await holder.connect();
      try {
        await holder.query('begin');
        await holder.query("insert into idempotency_keys(tenant_id,actor_key,operation,request_hash) values($1,$2,$3,'in-flight')", [
          s.a.tenantId,
          s.a.userId,
          `appointment.create:busy-${uid}`,
        ]);
        expect(
          expectStatus(
            await call('POST', '/appointments', { token: t, body: busyBody, headers: { 'idempotency-key': `busy-${uid}` } }),
            409,
          ).error.code,
        ).toBe('IDEMPOTENCY_IN_PROGRESS');
        await holder.query('rollback');
      } finally {
        await holder.end();
      }
      expectStatus(await call('POST', '/appointments', { token: t, body: busyBody, headers: { 'idempotency-key': `busy-${uid}` } }), 201);

      // (c) A response-less row left behind by the previous two-step implementation is taken over, not stuck forever.
      const legacyBody = { serviceId: s.service.id, startsAt: '2099-04-03T10:00:00Z' };
      await admin(
        "insert into idempotency_keys(tenant_id,actor_key,operation,request_hash,created_at) values($1,$2,$3,'legacy',now()-interval '1 day')",
        [s.a.tenantId, s.a.userId, `appointment.create:legacy-${uid}`],
      );
      const legacy = expectStatus(
        await call('POST', '/appointments', { token: t, body: legacyBody, headers: { 'idempotency-key': `legacy-${uid}` } }),
        201,
      );
      expect(
        expectStatus(
          await call('POST', '/appointments', { token: t, body: legacyBody, headers: { 'idempotency-key': `legacy-${uid}` } }),
          201,
        ).id,
      ).toBe(legacy.id);
      expect(await countAt(legacyBody.startsAt)).toBe(1);
    });

    it('rejects impossible calendar dates and keeps intentional 5xx error codes', async () => {
      const t = s.a.accessToken;
      expect((await call('GET', `/appointments/availability?serviceId=${s.service.id}&date=2099-02-31`, { token: t })).status).toBe(400);
      expect((await call('POST', '/holidays', { token: t, body: { date: '2099-02-30', name: 'Nope' } })).status).toBe(400);
      const original = aiService.reply;
      aiService.reply = async () => {
        throw new ServiceUnavailableException({ code: 'AI_PROVIDER_UNAVAILABLE', message: 'The AI provider is unavailable; please retry' });
      };
      try {
        expect(
          expectStatus(await call('POST', `/ai-employees/${s.employee.id}/test`, { token: t, body: { message: 'hi' } }), 503).error.code,
        ).toBe('AI_PROVIDER_UNAVAILABLE');
      } finally {
        aiService.reply = original;
      }
    });

    it('rejects a non-ASCII webhook signature with 401 rather than crashing', async () => {
      const raw = `{"eventId":"evt-utf-${uid}"}`;
      expect(
        (
          await call('POST', '/webhooks/fakepay', {
            body: raw,
            headers: { 'content-type': 'application/json', 'x-webhook-signature': 'é'.repeat(64) },
          })
        ).status,
      ).toBe(401);
    });

    // ---- AI receptionist -------------------------------------------------------------------------------------------
    // A separate tenant, so the quota exhausted above for Alpha does not apply. Days are in Asia/Kolkata (UTC+05:30).
    const kolkataDay = (offsetDays: number) =>
      new Date(Date.now() + offsetDays * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const kolkataIso = (day: string, time: string) => new Date(`${day}T${time}:00+05:30`).toISOString();

    it('AI receptionist: answers from business data and dry-runs bookings in the playground', async () => {
      s.g = await register(`Gamma Salon ${uid}`);
      const t = s.g.accessToken;
      s.g.day = kolkataDay(10);
      s.g.holiday = kolkataDay(11);
      expectStatus(await call('PATCH', '/tenant', { token: t, body: { timezone: 'Asia/Kolkata' } }), 200);
      s.g.haircut = expectStatus(
        await call('POST', '/services', { token: t, body: { name: 'Haircut', durationMin: 30, bufferMin: 0, priceMinor: 60000 } }),
        201,
      );
      expectStatus(
        await call('POST', '/services', { token: t, body: { name: 'Beard Trim', durationMin: 15, bufferMin: 0, priceMinor: 30000 } }),
        201,
      );
      expectStatus(
        await call('PUT', '/hours', {
          token: t,
          body: { hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, openTime: '09:00', closeTime: '17:00' })) },
        }),
        200,
      );
      expectStatus(await call('POST', '/holidays', { token: t, body: { date: s.g.holiday, name: 'Festival' } }), 201);
      const [employee] = expectStatus(await call('GET', '/ai-employees', { token: t }), 200);
      s.g.employee = employee;
      expectStatus(
        await call('PUT', `/ai-employees/${employee.id}/config`, {
          token: t,
          body: {
            persona: 'Receptionist',
            tone: 'friendly',
            responseStyle: 'concise',
            welcomeMessage: 'Hi!',
            instructions: 'Book appointments',
            allowedTools: ['get_business_info', 'search_knowledge', 'check_availability', 'book_appointment', 'handover_to_human'],
          },
        }),
        200,
      );
      expectStatus(
        await call('POST', '/knowledge/sources', {
          token: t,
          body: { title: 'Policies', content: 'Cancellations need 24 hours notice. Parking is free behind the salon.' },
        }),
        201,
      );
      expectStatus(await call('POST', `/ai-employees/${employee.id}/publish`, { token: t }), 200);
      expect(expectStatus(await call('POST', `/ai-employees/${employee.id}/activate`, { token: t }), 200).status).toBe('active');
      const test = async (message: string) =>
        expectStatus(await call('POST', `/ai-employees/${employee.id}/test`, { token: t, body: { message } }), 200);

      const hours = await test('What are your opening hours?');
      expect(hours.text).toContain('Mon 09:00-17:00');
      expect(hours.toolCalls.map((c: any) => c.name)).toEqual(['get_business_info']);
      expect((await test('What services do you offer?')).text).toContain(
        'We offer: Beard Trim (INR 300.00, 15 min), Haircut (INR 600.00, 30 min).',
      );
      expect((await test('Do you have parking for cars?')).text).toContain('Parking is free behind the salon');

      const availability = await test(`Is a Haircut available on ${s.g.day}?`);
      expect(availability.text).toContain('Available times: 09:00, 09:30, 10:00');
      expect(availability.toolCalls.map((c: any) => c.name)).toEqual(['get_business_info', 'check_availability']);
      expect((await test(`Can I book a Haircut on ${s.g.holiday}?`)).text).toContain(`no free Haircut slots on ${s.g.holiday}`);

      const dryRun = await test(`Book a Haircut on ${s.g.day} at 10:00, my name is Asha Rao, email asha-${uid}@example.com`);
      expect(dryRun.text).toContain('Test mode: no appointment was created');
      expect(dryRun.appointment).toBe(null);
      expect(dryRun.toolCalls.at(-1)).toMatchObject({ name: 'book_appointment', ok: true });
      expect(expectStatus(await call('GET', '/appointments', { token: t }), 200)).toEqual([]);
      expect(expectStatus(await call('GET', '/customers', { token: t }), 200)).toEqual([]);

      // Permissions and tenant isolation of the playground itself.
      expect((await call('POST', `/ai-employees/${s.employee.id}/test`, { token: s.staffToken, body: { message: 'hi' } })).status).toBe(
        403,
      );
      expect((await call('POST', `/ai-employees/${employee.id}/test`, { token: s.b.accessToken, body: { message: 'hi' } })).status).toBe(
        404,
      );
      expect((await call('POST', `/ai-employees/${employee.id}/test`, { body: { message: 'hi' } })).status).toBe(401);
    });

    it('AI receptionist: books an appointment over a multi-turn public chat, once per slot and within the per-chat limit', async () => {
      const t = s.g.accessToken;
      const day = s.g.day;
      const { publicKey } = expectStatus(await call('POST', '/public/chat/config', { token: t, body: { allowedDomains: [] } }), 201);
      const session = expectStatus(
        await call('POST', '/public/chat/sessions', { body: { tenantId: s.g.tenantId }, headers: { 'x-public-key': publicKey } }),
        201,
      );
      const headers = { 'x-chat-session-token': session.sessionToken };
      const say = async (text: string) =>
        expectStatus(await call('POST', `/public/chat/sessions/${session.sessionId}/messages`, { body: { text }, headers }), 201);
      const email = `asha-${uid}@example.com`;

      expect((await say("Hi, I'd like to book an appointment")).text).toContain(
        'To book, which service would you like? We offer: Beard Trim, Haircut',
      );
      expect((await say('A Haircut please')).text).toContain('which date would you like');
      expect((await say(day)).text).toContain('Available times: 09:00, 09:30, 10:00');
      expect((await say('10:00 works')).text).toContain('please share your name');
      const booked = await say(`My name is Asha Rao, email ${email}`);
      expect(booked.text).toContain(`Your Haircut on ${day} at 10:00 is confirmed`);
      expect(booked.handover).toBe(false);
      expect(booked.appointment).toMatchObject({ booked: true, status: 'confirmed', date: day, time: '10:00', timezone: 'Asia/Kolkata' });

      // The appointment, the customer and the link to the conversation really exist, in this tenant only.
      const [appointment] = expectStatus(await call('GET', '/appointments', { token: t }), 200);
      expect(appointment.id).toBe(booked.appointment.appointmentId);
      expect(new Date(appointment.starts_at).toISOString()).toBe(kolkataIso(day, '10:00'));
      expect(new Date(appointment.ends_at).toISOString()).toBe(kolkataIso(day, '10:30'));
      expect(appointment.service_id).toBe(s.g.haircut.id);
      const customer = expectStatus(await call('GET', `/customers/${appointment.customer_id}`, { token: t }), 200);
      expect(customer).toMatchObject({ name: 'Asha Rao', email });
      const [conversation] = expectStatus(await call('GET', '/conversations', { token: t }), 200);
      expect(conversation.customer_id).toBe(customer.id);
      const [event] = expectStatus(await call('GET', `/appointments/${appointment.id}/events`, { token: t }), 200);
      expect(event).toMatchObject({ actor: 'ai', event_type: 'created' });
      expect(event.metadata.conversationId).toBe(conversation.id);
      expect(expectStatus(await call('GET', '/appointments', { token: s.b.accessToken }), 200)).toEqual([]);
      const history = expectStatus(await call('GET', `/public/chat/sessions/${session.sessionId}/history`, { headers }), 200);
      expect(history.map((m: any) => m.role)).toEqual([
        'customer',
        'ai',
        'customer',
        'ai',
        'customer',
        'ai',
        'customer',
        'ai',
        'customer',
        'ai',
      ]);

      // The booked slot is no longer offered; the same customer is reused for a second booking.
      const taken = await say(`Please book a Haircut on ${day} at 10:00, my name is Asha Rao, email ${email}`);
      expect(taken.text).toContain(`10:00 is not available on ${day}. Available times: 09:00, 09:30, 10:30`);
      expect(taken.toolCalls.map((c: any) => c.name)).toEqual(['get_business_info', 'check_availability']);
      const second = await say('11:00 then');
      expect(second.text).toContain(`Your Haircut on ${day} at 11:00 is confirmed`);
      const appointments = expectStatus(await call('GET', '/appointments', { token: t }), 200);
      expect(appointments).toHaveLength(2);
      expect(appointments[1].customer_id).toBe(customer.id);
      expect(expectStatus(await call('GET', '/customers', { token: t }), 200)).toHaveLength(1);

      // At most two AI bookings per conversation.
      const third = await say(`Book a Haircut on ${day} at 12:00, my name is Asha Rao, email ${email}`);
      expect(third.text).toContain('maximum number of bookings');
      expect(third.appointment).toBe(null);
      expect(expectStatus(await call('GET', '/appointments', { token: t }), 200)).toHaveLength(2);

      // Asking for a person hands the conversation over; the AI then stays silent.
      expect((await say('Can I talk to a human?')).handover).toBe(true);
      expect(expectStatus(await call('GET', '/conversations', { token: t }), 200)[0].status).toBe('human_handover');
      s.g.publicKey = publicKey;
    });

    it('AI receptionist: drives the tool loop of a real provider with tenant isolation, validation, provider errors and an iteration limit', async () => {
      const t = s.g.accessToken;
      const day = s.g.day;
      const requests: any[] = [];
      let script: Array<{ status?: number; content?: string; calls?: Array<{ name: string; arguments: string }> }> = [];
      const server = createServer((req, res) => {
        let raw = '';
        req.on('data', (chunk) => (raw += chunk));
        req.on('end', () => {
          requests.push(JSON.parse(raw));
          const step = script.shift() ?? { content: 'Done.' };
          res.writeHead(step.status ?? 200, { 'content-type': 'application/json' });
          const toolCalls = step.calls?.map((c, i) => ({ id: `call_${requests.length}_${i}`, type: 'function', function: c }));
          res.end(
            JSON.stringify({ choices: [{ message: { content: step.content ?? null, ...(toolCalls ? { tool_calls: toolCalls } : {}) } }] }),
          );
        });
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
      const engine = aiService as any;
      const original = engine.provider;
      engine.provider = new OpenAiCompatibleProvider(
        `http://127.0.0.1:${(server.address() as any).port}`,
        'test-key',
        'test-model',
        5000,
        500,
      );
      const test = async (message: string, status = 200) =>
        expectStatus(await call('POST', `/ai-employees/${s.g.employee.id}/test`, { token: t, body: { message } }), status);
      const lastToolResult = () => JSON.parse(requests.at(-1).messages.at(-1).content);
      try {
        // One tool round: the result goes back to the model, which then answers.
        script = [{ calls: [{ name: 'get_business_info', arguments: '{}' }] }, { content: 'We are open 09:00-17:00.' }];
        const info = await test('When are you open?');
        expect(info).toMatchObject({ text: 'We are open 09:00-17:00.', provider: 'openai-compatible', simulated: false, handover: false });
        expect(info.toolCalls).toEqual([{ name: 'get_business_info', arguments: {}, ok: true }]);
        expect(requests[0].tools.map((tool: any) => tool.function.name)).toEqual([
          'get_business_info',
          'search_knowledge',
          'check_availability',
          'book_appointment',
          'handover_to_human',
        ]);
        expect(requests[0].tool_choice).toBe('auto');
        expect(requests[1].messages.at(-2).tool_calls[0].function.name).toBe('get_business_info');
        const business = JSON.parse(requests[1].messages.at(-1).content);
        expect(business.services.map((x: any) => x.name)).toEqual(['Beard Trim', 'Haircut']);
        expect(business.today).toBe(kolkataDay(0));

        // Another tenant's service id is not visible to this tenant's tools.
        script = [
          { calls: [{ name: 'check_availability', arguments: JSON.stringify({ serviceId: s.service.id, date: day }) }] },
          { content: 'Sorry.' },
        ];
        const foreign = await test('Is there a slot?');
        expect(foreign.toolCalls[0]).toMatchObject({ name: 'check_availability', ok: false });
        expect(foreign.toolCalls[0].error).toContain('Service not found');

        // Malformed arguments, invalid input and unknown tools come back to the model as errors, not as 500s.
        script = [
          {
            calls: [
              { name: 'check_availability', arguments: '{not json' },
              {
                name: 'book_appointment',
                arguments: JSON.stringify({
                  serviceId: s.g.haircut.id,
                  date: day,
                  time: '25:00',
                  customerName: 'X',
                  email: 'x@example.com',
                }),
              },
              { name: 'drop_tables', arguments: '{}' },
            ],
          },
          { content: 'Let me check.' },
        ];
        const invalid = await test('Book me in');
        expect(invalid.toolCalls.map((c: any) => [c.name, c.ok, c.error])).toEqual([
          ['check_availability', false, 'serviceId is required'],
          ['book_appointment', false, 'time must be HH:MM (24 h)'],
          ['drop_tables', false, 'Tool drop_tables is not allowed for this AI employee'],
        ]);

        // A booking for a slot that is already taken is refused with alternatives (public chat, so it is not a dry run).
        const session = expectStatus(
          await call('POST', '/public/chat/sessions', { body: { tenantId: s.g.tenantId }, headers: { 'x-public-key': s.g.publicKey } }),
          201,
        );
        script = [
          {
            calls: [
              {
                name: 'book_appointment',
                arguments: JSON.stringify({
                  serviceId: s.g.haircut.id,
                  date: day,
                  time: '10:00',
                  customerName: 'Late',
                  phone: '+919999999999',
                }),
              },
            ],
          },
          { content: 'That time is taken.' },
        ];
        const late = expectStatus(
          await call('POST', `/public/chat/sessions/${session.sessionId}/messages`, {
            body: { text: 'Book 10:00' },
            headers: { 'x-chat-session-token': session.sessionToken },
          }),
          201,
        );
        expect(late.text).toBe('That time is taken.');
        expect(lastToolResult()).toMatchObject({ booked: false, reason: 'SLOT_UNAVAILABLE' });
        expect(lastToolResult().alternatives.includes('10:00')).toBe(false);
        expect(expectStatus(await call('GET', '/appointments', { token: t }), 200)).toHaveLength(2);

        // A transient provider error is retried once; a persistent one is a 503 with a stable code.
        script = [{ status: 500 }, { content: 'Recovered.' }];
        let before = requests.length;
        expect((await test('hello')).text).toBe('Recovered.');
        expect(requests.length - before).toBe(2);
        script = [{ status: 500 }, { status: 503 }];
        before = requests.length;
        expect((await test('hello', 503)).error.code).toBe('AI_PROVIDER_UNAVAILABLE');
        expect(requests.length - before).toBe(2);

        // A model that never stops calling tools is cut off and the conversation goes to staff.
        process.env.AI_MAX_TOOL_ITERATIONS = '2';
        const loop = { calls: [{ name: 'get_business_info', arguments: '{}' }] };
        script = [loop, loop, loop, loop];
        before = requests.length;
        const limited = await test('loop forever');
        expect(requests.length - before).toBe(3);
        expect(limited).toMatchObject({ handover: true, guardrails: ['tool_iteration_limit'] });
        expect(limited.toolCalls).toHaveLength(2);

        // Tools the employee is not allowed to use are neither offered nor executed.
        expectStatus(
          await call('PUT', `/ai-employees/${s.g.employee.id}/config`, { token: t, body: { allowedTools: ['get_business_info'] } }),
          200,
        );
        expectStatus(await call('POST', `/ai-employees/${s.g.employee.id}/publish`, { token: t }), 200);
        script = [
          {
            calls: [
              {
                name: 'book_appointment',
                arguments: JSON.stringify({
                  serviceId: s.g.haircut.id,
                  date: day,
                  time: '15:00',
                  customerName: 'X',
                  email: 'x@example.com',
                }),
              },
            ],
          },
          { content: 'I cannot book.' },
        ];
        const restricted = await test('book it');
        expect(requests.at(-2).tools.map((tool: any) => tool.function.name)).toEqual(['get_business_info']);
        expect(restricted.toolCalls[0]).toMatchObject({
          name: 'book_appointment',
          ok: false,
          error: 'Tool book_appointment is not allowed for this AI employee',
        });
      } finally {
        delete process.env.AI_MAX_TOOL_ITERATIONS;
        engine.provider = original;
        server.close();
      }
      expect(
        expectStatus(await call('GET', '/appointments', { token: s.a.accessToken }), 200).some((a: any) => a.service_id === s.g.haircut.id),
      ).toBe(false);
    });

    // ---- Production readiness: rate limits, email, appointment self-service, tool security, languages -------------
    /** Delivers everything queued in the outbox (jobs are disabled in tests). */
    const deliverMail = async () => {
      while ((await worker.process()) > 0);
    };
    const linkToken = (text: string) => new URL(text.match(/https?:\/\/\S+/)![0]).searchParams.get('token');
    const testIp = () => `198.18.${randomBytes(2).join('.')}`;

    /** A tenant with an active AI receptionist allowed to use every tool, and a public chat. */
    const setupReceptionist = async (name: string, languages: string[]) => {
      const reg = await register(`${name} ${uid}`);
      const t = reg.accessToken;
      expectStatus(await call('PATCH', '/tenant', { token: t, body: { timezone: 'Asia/Kolkata' } }), 200);
      const haircut = expectStatus(
        await call('POST', '/services', { token: t, body: { name: 'Haircut', durationMin: 30, bufferMin: 0, priceMinor: 60000 } }),
        201,
      );
      const hours = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, openTime: '09:00', closeTime: '17:00' }));
      expectStatus(await call('PUT', '/hours', { token: t, body: { hours } }), 200);
      const [employee] = expectStatus(await call('GET', '/ai-employees', { token: t }), 200);
      expectStatus(
        await call('PUT', `/ai-employees/${employee.id}/config`, {
          token: t,
          body: {
            persona: 'Receptionist',
            tone: 'friendly',
            responseStyle: 'concise',
            welcomeMessage: 'Hi!',
            instructions: 'Help customers',
            languages,
            allowedTools: [...AI_TOOL_NAMES],
          },
        }),
        200,
      );
      expectStatus(
        await call('POST', '/knowledge/sources', { token: t, body: { title: 'Policies', content: 'Cancellations need 24 hours notice.' } }),
        201,
      );
      expectStatus(await call('POST', `/ai-employees/${employee.id}/publish`, { token: t }), 200);
      expectStatus(await call('POST', `/ai-employees/${employee.id}/activate`, { token: t }), 200);
      const { publicKey } = expectStatus(await call('POST', '/public/chat/config', { token: t, body: { allowedDomains: [] } }), 201);
      const chat = async () => {
        const session = expectStatus(
          await call('POST', '/public/chat/sessions', { body: { tenantId: reg.tenantId }, headers: { 'x-public-key': publicKey } }),
          201,
        );
        const headers = { 'x-chat-session-token': session.sessionToken };
        const say = async (text: string) =>
          expectStatus(await call('POST', `/public/chat/sessions/${session.sessionId}/messages`, { body: { text }, headers }), 201);
        return { session, headers, say };
      };
      const appointment = async (id: string) =>
        expectStatus(await call('GET', '/appointments', { token: t }), 200).find((a: any) => a.id === id);
      return { t, tenantId: reg.tenantId, employee, haircut, chat, appointment };
    };

    /** A local server speaking the Chat Completions protocol, answering from a script, installed as the AI provider. */
    const fakeLlm = async () => {
      const requests: any[] = [];
      const state: { script: Array<{ status?: number; content?: string; calls?: Array<{ name: string; arguments: string }> }> } = {
        script: [],
      };
      const server = createServer((req, res) => {
        let raw = '';
        req.on('data', (chunk) => (raw += chunk));
        req.on('end', () => {
          requests.push(JSON.parse(raw));
          const step = state.script.shift() ?? { content: 'Done.' };
          res.writeHead(step.status ?? 200, { 'content-type': 'application/json' });
          const toolCalls = step.calls?.map((c, i) => ({ id: `call_${requests.length}_${i}`, type: 'function', function: c }));
          res.end(
            JSON.stringify({ choices: [{ message: { content: step.content ?? null, ...(toolCalls ? { tool_calls: toolCalls } : {}) } }] }),
          );
        });
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
      const engine = aiService as any;
      const original = engine.provider;
      engine.provider = new OpenAiCompatibleProvider(
        `http://127.0.0.1:${(server.address() as any).port}`,
        'test-key',
        'test-model',
        5000,
        500,
        0,
      );
      const call1 = (name: string, args: Record<string, unknown>) => ({ calls: [{ name, arguments: JSON.stringify(args) }] });
      return {
        requests,
        state,
        call1,
        /** The result of the last tool call, as the model received it. */
        lastToolResult: () => JSON.parse(requests.at(-1).messages.at(-1).content),
        restore: () => {
          engine.provider = original;
          server.close();
        },
      };
    };

    it('rate-limits logins, password-reset emails and public chat messages with 429 and Retry-After', async () => {
      const ip = testIp();
      const email = `ratelimit-${uid}@example.com`;
      const login = (from: string, address = email) =>
        call('POST', '/auth/login', { ip: from, body: { email: address, password: 'Wrong-password-1' } });
      for (let i = 0; i < 10; i++) expect((await login(ip)).status).toBe(401);
      const limited = await login(ip);
      expect(limited.status).toBe(429);
      expect(limited.body.error.code).toBe('RATE_LIMITED');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      // The limit is per address and account: the same account elsewhere, and another account here, still get through.
      expect((await login(testIp())).status).toBe(401);
      expect((await login(ip, `someone-else-${uid}@example.com`)).status).toBe(401);
      // Password-reset emails to one address are limited, whichever addresses ask for them.
      const target = `alphasalon${uid}-${uid}@example.com`;
      for (let i = 0; i < 5; i++) expectStatus(await call('POST', '/auth/forgot-password', { ip: testIp(), body: { email: target } }), 200);
      expect((await call('POST', '/auth/forgot-password', { ip: testIp(), body: { email: target } })).status).toBe(429);
      // Public chat: 20 messages a minute per session.
      const { publicKey } = expectStatus(
        await call('POST', '/public/chat/config', { token: s.a.accessToken, body: { allowedDomains: [] } }),
        201,
      );
      const session = expectStatus(
        await call('POST', '/public/chat/sessions', { body: { tenantId: s.a.tenantId }, headers: { 'x-public-key': publicKey } }),
        201,
      );
      const headers = { 'x-chat-session-token': session.sessionToken };
      const send = () => call('POST', `/public/chat/sessions/${session.sessionId}/messages`, { body: { text: 'hello' }, headers });
      for (let i = 0; i < 20; i++) expect((await send()).status).toBe(201);
      expect((await send()).status).toBe(429);
    });

    it('sends verification, password-reset and invitation emails through the encrypted outbox', async () => {
      await deliverMail();
      const reg = await register(`Mail Check ${uid}`);
      const email = `mailcheck${uid}-${uid}@example.com`;
      if (ADMIN_URL) {
        const queued = (
          await admin("select payload from outbox_events where event_type='mail.send' and tenant_id=$1 and processed_at is null", [
            reg.tenantId,
          ])
        ).rows;
        expect(queued).toHaveLength(1);
        expect(queued[0].payload.kind).toBe('verify_email');
        // The one-time token is not readable in the database.
        expect(JSON.stringify(queued[0].payload).includes(reg.verificationToken)).toBe(false);
      }
      await deliverMail();
      const verification = mailer.sent.filter((m) => m.to === email && m.subject === 'Verify your email address').at(-1)!;
      expect(linkToken(verification.text)).toBe(reg.verificationToken);
      expectStatus(await call('POST', '/auth/verify-email', { body: { token: linkToken(verification.text) } }), 200);
      if (ADMIN_URL) {
        const sent = (await admin("select payload from outbox_events where event_type='mail.send' and tenant_id=$1", [reg.tenantId]))
          .rows[0].payload;
        expect(sent).toEqual({ kind: 'verify_email', redacted: true });
      }

      // Password reset, end to end with the token from the email.
      expectStatus(await call('POST', '/auth/forgot-password', { body: { email } }), 200);
      expectStatus(await call('POST', '/auth/forgot-password', { body: { email: `nobody-${uid}@example.com` } }), 200);
      await deliverMail();
      const reset = mailer.sent.filter((m) => m.to === email && m.subject === 'Reset your password').at(-1)!;
      expectStatus(
        await call('POST', '/auth/reset-password', { body: { token: linkToken(reset.text), password: 'New-Correct-Horse-43' } }),
        200,
      );
      expectStatus(await call('POST', '/auth/login', { body: { email, password: 'New-Correct-Horse-43' } }), 200);
      expect(mailer.sent.some((m) => m.to === `nobody-${uid}@example.com`)).toBe(false);

      // Invitation, accepted with the token from the email.
      const invitee = `invitee-${uid}@example.com`;
      expectStatus(await call('POST', '/staff/invitations', { token: reg.accessToken, body: { email: invitee, role: 'staff' } }), 201);
      await deliverMail();
      const invitation = mailer.sent.filter((m) => m.to === invitee).at(-1)!;
      expect(invitation.subject).toContain('Mail Check');
      expectStatus(
        await call('POST', '/auth/invitations/accept', { body: { token: linkToken(invitation.text), password: PASSWORD } }),
        200,
      );

      // A failed delivery stays queued (still sealed) and is retried.
      if (ADMIN_URL) {
        const original = mailer.send;
        mailer.send = async () => {
          throw new Error('smtp down');
        };
        try {
          expectStatus(await call('POST', '/auth/resend-verification', { body: { email: invitee } }), 200);
          expectStatus(await call('POST', '/auth/forgot-password', { body: { email: invitee } }), 200);
          await worker.process();
        } finally {
          mailer.send = original;
        }
        const failed = (
          await admin(
            "select attempts,last_error,payload from outbox_events where event_type='mail.send' and processed_at is null and last_error='smtp down'",
          )
        ).rows;
        expect(failed.length).toBeGreaterThanOrEqual(1);
        expect(failed.every((row: any) => row.attempts === 1 && typeof row.payload.sealed === 'string')).toBe(true);
        await admin("update outbox_events set available_at=now() where event_type='mail.send' and processed_at is null");
        await deliverMail();
        expect(mailer.sent.some((m) => m.to === invitee && m.subject === 'Reset your password')).toBe(true);
      }
    });

    it('AI receptionist: reschedules and cancels an appointment booked in the same chat only after the customer confirms', async () => {
      const d = await setupReceptionist('Delta Salon', ['en', 'hi']);
      s.d = d;
      const day = kolkataDay(12);
      const { say } = await d.chat();
      const booked = await say(`Book a Haircut on ${day} at 10:00, my name is Ravi Kumar, email ravi-${uid}@example.com`);
      const id = booked.appointment.appointmentId;
      const reminder = expectStatus(
        await call('POST', `/appointments/${id}/reminders`, {
          token: d.t,
          body: { channel: 'email', remindAt: kolkataIso(kolkataDay(11), '09:00') },
        }),
        201,
      );

      expect((await say('Can I move my haircut to 11:30?')).text).toBe(
        `To reschedule your Haircut on ${day} at 10:00 to ${day} at 11:30, reply YES to confirm.`,
      );
      expect(new Date((await d.appointment(id)).starts_at).toISOString()).toBe(kolkataIso(day, '10:00')); // nothing changed yet
      const moved = await say('yes');
      expect(moved.text).toBe(`Your Haircut is now on ${day} at 11:30.`);
      expect(moved.appointmentChanges[0]).toMatchObject({ action: 'rescheduled', rescheduled: true });
      expect(new Date((await d.appointment(id)).starts_at).toISOString()).toBe(kolkataIso(day, '11:30'));

      expect((await say('Please cancel my appointment')).text).toBe(`To cancel your Haircut on ${day} at 11:30, reply YES to confirm.`);
      expect((await d.appointment(id)).status).toBe('confirmed');
      const cancelled = await say('yes');
      expect(cancelled.text).toBe(`Your Haircut on ${day} at 11:30 has been cancelled.`);
      expect((await d.appointment(id)).status).toBe('cancelled');
      const events = expectStatus(await call('GET', `/appointments/${id}/events`, { token: d.t }), 200);
      expect(events.map((e: any) => [e.event_type, e.actor])).toEqual([
        ['created', 'ai'],
        ['rescheduled', 'ai'],
        ['cancelled', 'ai'],
      ]);
      expect(events[2].metadata.conversationId).toBe(events[0].metadata.conversationId);
      const reminders = expectStatus(await call('GET', `/appointments/${id}/reminders`, { token: d.t }), 200);
      expect(reminders.find((x: any) => x.id === reminder.id).status).toBe('cancelled');
      // Nothing left to manage in this chat: the receptionist asks the customer to verify instead.
      expect((await say('cancel my appointment')).text).toContain('Please share the email address you booked with');
    });

    it('AI receptionist: a returning customer manages an appointment from a new chat only after verifying their email', async () => {
      const d = s.d;
      const day = kolkataDay(13);
      const email = `meera-${uid}@example.com`;
      const first = await d.chat();
      const id = (await first.say(`Book a Haircut on ${day} at 14:00, my name is Meera, email ${email}`)).appointment.appointmentId;

      const second = await d.chat();
      expect((await second.say('I want to cancel my appointment')).text).toContain('Please share the email address');
      expect((await second.say(`My email is ${email}`)).text).toBe(`To cancel, please enter the 6-digit code we sent to ${email}.`);
      await deliverMail();
      const codeMail = mailer.sent.filter((m) => m.to === email && /verification code/.test(m.subject)).at(-1)!;
      const code = codeMail.text.match(/\b(\d{6})\b/)![1];
      const wrong = code === '000000' ? '111111' : '000000';
      expect((await second.say(wrong)).text).toContain('it was not accepted (WRONG_CODE)');
      const verified = await second.say(code);
      expect(verified.text).toBe(`To cancel your Haircut on ${day} at 14:00, reply YES to confirm.`);
      expect(verified.toolCalls[0]).toEqual({ name: 'verify_customer', arguments: { email, code: '******' }, ok: true });
      expect((await second.say('yes')).text).toBe(`Your Haircut on ${day} at 14:00 has been cancelled.`);
      expect((await d.appointment(id)).status).toBe('cancelled');

      // An unknown address gets the same answer, and no email is sent.
      const third = await d.chat();
      await third.say('cancel my booking');
      expect((await third.say(`My email is stranger-${uid}@example.com`)).text).toContain('please enter the 6-digit code');
      await deliverMail();
      expect(mailer.sent.some((m) => m.to === `stranger-${uid}@example.com`)).toBe(false);

      // Five wrong codes burn the code: even the right one is refused afterwards.
      const fourth = await d.chat();
      await fourth.say('cancel my booking');
      await fourth.say(`My email is ${email}`);
      await deliverMail();
      const fresh = mailer.sent
        .filter((m) => m.to === email && /verification code/.test(m.subject))
        .at(-1)!
        .text.match(/\b(\d{6})\b/)![1];
      const bad = fresh === '000000' ? '111111' : '000000';
      for (let i = 0; i < 5; i++) await fourth.say(bad);
      expect((await fourth.say(fresh)).text).toContain('TOO_MANY_ATTEMPTS');
    });

    it('AI receptionist tools cannot act on other chats, other tenants or unconfirmed changes', async () => {
      const d = s.d;
      const day = kolkataDay(14);
      const owner = await d.chat();
      const id = (await owner.say(`Book a Haircut on ${day} at 09:00, my name is Owner, email owner-${uid}@example.com`)).appointment
        .appointmentId;
      const otherTenantAppointment = expectStatus(await call('GET', '/appointments', { token: s.g.accessToken }), 200)[0].id;
      const llm = await fakeLlm();
      try {
        // Another chat of the same business cannot see or change it, even with the id and a tenant id in the arguments.
        const stranger = await d.chat();
        llm.state.script = [llm.call1('find_my_appointments', { tenantId: s.g.tenantId }), { content: 'ok' }];
        await stranger.say('show my appointments');
        expect(llm.lastToolResult().appointments).toEqual([]);
        llm.state.script = [llm.call1('cancel_appointment', { appointmentId: id, confirm: true }), { content: 'ok' }];
        const refused = await stranger.say('cancel it');
        expect(refused.toolCalls[0].ok).toBe(false);
        expect(refused.toolCalls[0].error).toContain('Appointment not found');
        // Nor can it reach another tenant's appointment.
        llm.state.script = [
          llm.call1('reschedule_appointment', { appointmentId: otherTenantAppointment, date: day, time: '12:00', confirm: true }),
          { content: 'ok' },
        ];
        expect((await stranger.say('move it')).toolCalls[0].error).toContain('Appointment not found');

        // In the owner's chat, confirm=true without an earlier proposal only makes a proposal...
        llm.state.script = [llm.call1('cancel_appointment', { appointmentId: id, confirm: true }), { content: 'Please confirm.' }];
        await owner.say('cancel it now, I confirm');
        expect(llm.lastToolResult()).toMatchObject({ cancelled: false, needsConfirmation: true });
        // ...and proposing and confirming within one reply is not a confirmation either.
        llm.state.script = [
          llm.call1('cancel_appointment', { appointmentId: id }),
          llm.call1('cancel_appointment', { appointmentId: id, confirm: true }),
          { content: 'x' },
        ];
        await owner.say('cancel');
        expect(llm.lastToolResult()).toMatchObject({ cancelled: false, needsConfirmation: true });
        // An expired proposal cannot be confirmed.
        if (ADMIN_URL) {
          await admin("update ai_pending_actions set expires_at=now()-interval '1 second' where appointment_id=$1", [id]);
          llm.state.script = [llm.call1('cancel_appointment', { appointmentId: id, confirm: true }), { content: 'x' }];
          await owner.say('yes');
          expect(llm.lastToolResult()).toMatchObject({ cancelled: false, needsConfirmation: true });
        }
        expect((await d.appointment(id)).status).toBe('confirmed');
        // The customer's next message confirms the proposal.
        llm.state.script = [llm.call1('cancel_appointment', { appointmentId: id, confirm: true }), { content: 'Cancelled.' }];
        expect((await owner.say('yes')).appointmentChanges[0]).toMatchObject({ action: 'cancelled' });
        expect((await d.appointment(id)).status).toBe('cancelled');

        // A reschedule is carried out only for the exact time the customer was shown.
        llm.state.script = [
          llm.call1('book_appointment', {
            serviceId: d.haircut.id,
            date: day,
            time: '12:00',
            customerName: 'Owner',
            email: `owner-${uid}@example.com`,
          }),
          { content: 'Booked.' },
        ];
        const second = (await owner.say('book 12:00')).appointment.appointmentId;
        llm.state.script = [
          llm.call1('reschedule_appointment', { appointmentId: second, date: day, time: '13:00' }),
          { content: 'Confirm 13:00?' },
        ];
        await owner.say('move it to 13:00');
        llm.state.script = [
          llm.call1('reschedule_appointment', { appointmentId: second, date: day, time: '13:30', confirm: true }),
          { content: 'x' },
        ];
        await owner.say('yes');
        expect(llm.lastToolResult()).toMatchObject({ rescheduled: false, needsConfirmation: true });
        expect(new Date((await d.appointment(second)).starts_at).toISOString()).toBe(kolkataIso(day, '12:00'));
        llm.state.script = [
          llm.call1('reschedule_appointment', { appointmentId: second, date: day, time: '13:30', confirm: true }),
          { content: 'Moved.' },
        ];
        await owner.say('yes, 13:30');
        expect(llm.lastToolResult()).toMatchObject({ rescheduled: true });
        expect(new Date((await d.appointment(second)).starts_at).toISOString()).toBe(kolkataIso(day, '13:30'));

        // The playground never manages appointments or sends verification codes.
        const sentBefore = mailer.sent.length;
        llm.state.script = [
          {
            calls: [
              { name: 'find_my_appointments', arguments: '{}' },
              { name: 'verify_customer', arguments: JSON.stringify({ email: `owner-${uid}@example.com` }) },
              { name: 'cancel_appointment', arguments: JSON.stringify({ appointmentId: second, confirm: true }) },
            ],
          },
          { content: 'x' },
        ];
        const playground = expectStatus(
          await call('POST', `/ai-employees/${d.employee.id}/test`, { token: d.t, body: { message: 'cancel' } }),
          200,
        );
        expect(playground.toolCalls.map((c: any) => c.ok)).toEqual([false, false, false]);
        expect(playground.toolCalls[0].error).toContain('only available to customers in a chat');
        await deliverMail();
        expect(mailer.sent.length).toBe(sentBefore);
        expect((await d.appointment(second)).status).toBe('confirmed');
      } finally {
        llm.restore();
      }
    });

    it('AI receptionist: books a contested slot exactly once when several chats ask at the same moment', async () => {
      const d = s.d;
      const day = kolkataDay(15);
      const chats = await Promise.all([d.chat(), d.chat(), d.chat()]);
      const replies = await Promise.all(
        chats.map((c, i) => c.say(`Book a Haircut on ${day} at 15:00, my name is Racer ${'ABC'[i]}, email racer${i}-${uid}@example.com`)),
      );
      expect(replies.filter((r) => r.appointment?.booked)).toHaveLength(1);
      expect(replies.filter((r) => !r.appointment && /was just taken|is not available/.test(r.text))).toHaveLength(2);
      const atThatTime = expectStatus(await call('GET', '/appointments', { token: d.t }), 200).filter(
        (a: any) => new Date(a.starts_at).toISOString() === kolkataIso(day, '15:00') && ['requested', 'confirmed'].includes(a.status),
      );
      expect(atThatTime).toHaveLength(1);
    });

    it('AI receptionist: re-checks a slot under the booking lock, so a booking made meanwhile is never doubled', async () => {
      if (!ADMIN_URL) return;
      const d = s.d;
      const day = kolkataDay(16);
      const { say } = await d.chat();
      // Another booking path holds the tenant's booking lock and is about to take 16:00.
      const competitor = new Client({ connectionString: ADMIN_URL });
      await competitor.connect();
      try {
        await competitor.query('begin');
        await competitor.query('select pg_advisory_xact_lock(hashtext($1))', [`bookings:${d.tenantId}`]);
        let settled = false;
        const pending = say(`Book a Haircut on ${day} at 16:00, my name is Late Comer, email late-${uid}@example.com`).finally(() => {
          settled = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(settled).toBe(false); // the AI booking waits for the lock
        await competitor.query("insert into appointments(tenant_id,service_id,starts_at,ends_at,status) values($1,$2,$3,$4,'confirmed')", [
          d.tenantId,
          d.haircut.id,
          kolkataIso(day, '16:00'),
          kolkataIso(day, '16:30'),
        ]);
        await competitor.query('commit');
        const reply = await pending;
        expect(reply.appointment).toBe(null);
        expect(reply.text).toContain('was just taken');
      } finally {
        await competitor.end();
      }
      const atThatTime = expectStatus(await call('GET', '/appointments', { token: d.t }), 200).filter(
        (a: any) => new Date(a.starts_at).toISOString() === kolkataIso(day, '16:00') && a.status === 'confirmed',
      );
      expect(atThatTime).toHaveLength(1);
    });

    it("AI receptionist: replies in the customer's language when the business supports it, and translates fixed messages", async () => {
      const d = s.d; // languages: en, hi
      const llm = await fakeLlm();
      try {
        const hindi = await d.chat();
        llm.state.script = [{ content: 'नमस्ते! मैं आपकी कैसे मदद कर सकता हूँ?' }];
        const greeting = await hindi.say('नमस्ते, मुझे अपॉइंटमेंट चाहिए');
        expect(greeting).toMatchObject({ language: 'hi', text: 'नमस्ते! मैं आपकी कैसे मदद कर सकता हूँ?' });
        expect(llm.requests.at(-1).messages[0].content).toContain('Reply in Hindi');
        // A short follow-up keeps the conversation's language.
        llm.state.script = [{ content: 'ठीक है' }];
        expect((await hindi.say('10:00')).language).toBe('hi');
        // A language the business does not support is answered in its first language.
        const spanish = await d.chat();
        llm.state.script = [{ content: 'Hello! I can help in English or Hindi.' }];
        expect((await spanish.say('Hola, quiero reservar una cita')).language).toBe('en');
        expect(llm.requests.at(-1).messages[0].content).toContain('Reply in English');
        expect(llm.requests.at(-1).messages[0].content).toContain('You can help in: English, Hindi');
        // Asking for a person in Hindi hands over even if the model does not; later messages get the Hindi notice.
        llm.state.script = [{ content: 'ठीक है' }];
        expect((await hindi.say('मुझे किसी इंसान से बात करनी है')).handover).toBe(true);
        expect((await hindi.say('कब तक?')).text).toBe('हमारी टीम का कोई सदस्य जल्द ही आपको जवाब देगा।');
        // The fallback after the tool limit is translated too.
        process.env.AI_MAX_TOOL_ITERATIONS = '1';
        const loop = llm.call1('get_business_info', {});
        llm.state.script = [loop, loop];
        const limited = expectStatus(
          await call('POST', `/ai-employees/${d.employee.id}/test`, { token: d.t, body: { message: 'मुझे सेवाओं के बारे में बताइए' } }),
          200,
        );
        expect(limited.text).toBe('क्षमा करें, मैं यह अनुरोध पूरा नहीं कर सका। हमारी टीम का कोई सदस्य आपसे संपर्क करेगा।');
      } finally {
        delete process.env.AI_MAX_TOOL_ITERATIONS;
        llm.restore();
      }
    });

    it('applies the most restrictive plan limit to a tenant without a subscription', async () => {
      if (!ADMIN_URL) return;
      const reg = await register(`No Plan ${uid}`);
      const [employee] = expectStatus(await call('GET', '/ai-employees', { token: reg.accessToken }), 200);
      await admin('delete from subscriptions where tenant_id=$1', [reg.tenantId]);
      const limit = Number(
        (
          await admin(
            "select min(pl.limit_value) v from plan_limits pl join plans p on p.id=pl.plan_id where p.active and pl.metric='ai_test_runs' and pl.limit_value>0",
          )
        ).rows[0].v,
      );
      await admin("insert into usage_events(tenant_id,event_type,quantity) values($1,'ai_test_run',$2)", [reg.tenantId, limit - 1]);
      expectStatus(await call('POST', `/ai-employees/${employee.id}/test`, { token: reg.accessToken, body: { message: 'hi' } }), 200);
      expect(
        expectStatus(await call('POST', `/ai-employees/${employee.id}/test`, { token: reg.accessToken, body: { message: 'hi' } }), 409)
          .error.code,
      ).toBe('USAGE_LIMIT_EXCEEDED');
    });

    it('pages conversation messages backwards without dropping the newest message', async () => {
      const t = s.a.accessToken;
      const conversation = (
        await admin("insert into conversations(tenant_id,channel,status) values($1,'web_chat','ai_handling') returning id", [s.a.tenantId])
      ).rows[0];
      for (const [i, text] of ['first', 'second', 'third'].entries())
        await admin(
          "insert into messages(tenant_id,conversation_id,role,text,created_at) values($1,$2,'customer',$3,now()-make_interval(mins=>$4))",
          [s.a.tenantId, conversation.id, text, 10 - i],
        );
      const page1 = expectStatus(await call('GET', `/conversations/${conversation.id}/messages?limit=2`, { token: t }), 200);
      expect(page1.messages.map((m: any) => m.text)).toEqual(['second', 'third']);
      assert.ok(page1.nextCursor, 'earlier messages exist');
      const page2 = expectStatus(
        await call('GET', `/conversations/${conversation.id}/messages?limit=2&before=${page1.nextCursor}`, { token: t }),
        200,
      );
      expect(page2.messages.map((m: any) => m.text)).toEqual(['first']);
      expect(page2.nextCursor).toBe(null);
      // The unpaged form returns everything in order.
      expect(
        expectStatus(await call('GET', `/conversations/${conversation.id}/messages`, { token: t }), 200).map((m: any) => m.text),
      ).toEqual(['first', 'second', 'third']);
    });

    it('never double-books a slot for appointments without a staff member', async () => {
      const t = s.a.accessToken;
      const day = new Date(Date.now() + 12 * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const startsAt = new Date(`${day}T11:00:00+05:30`).toISOString();
      const booking = { serviceId: s.service.id, startsAt };
      const first = expectStatus(
        await call('POST', '/appointments', { token: t, body: booking, headers: { 'idempotency-key': `u1-${uid}` } }),
        201,
      );
      const clash = await call('POST', '/appointments', { token: t, body: booking, headers: { 'idempotency-key': `u2-${uid}` } });
      expect(clash.status).toBe(409);
      expect(clash.body.error.code).toBe('SLOT_UNAVAILABLE');
      // An overlapping (not identical) start also conflicts.
      const overlap = new Date(new Date(startsAt).getTime() + 5 * 60000).toISOString();
      expect(
        (
          await call('POST', '/appointments', {
            token: t,
            body: { ...booking, startsAt: overlap },
            headers: { 'idempotency-key': `u3-${uid}` },
          })
        ).status,
      ).toBe(409);
      // Rescheduling another unstaffed booking onto the taken time conflicts too, but moving the booking itself does not.
      const later = new Date(new Date(startsAt).getTime() + 3 * 3600000).toISOString();
      const second = expectStatus(
        await call('POST', '/appointments', {
          token: t,
          body: { ...booking, startsAt: later },
          headers: { 'idempotency-key': `u4-${uid}` },
        }),
        201,
      );
      const intoTaken = await call('PATCH', `/appointments/${second.id}/reschedule`, {
        token: t,
        body: { startsAt: first.starts_at, endsAt: first.ends_at },
      });
      expect(intoTaken.status).toBe(409);
      const shifted = new Date(new Date(first.starts_at).getTime() + 15 * 60000);
      expectStatus(
        await call('PATCH', `/appointments/${first.id}/reschedule`, {
          token: t,
          body: { startsAt: shifted.toISOString(), endsAt: new Date(shifted.getTime() + 30 * 60000).toISOString() },
        }),
        200,
      );
    });

    it('lets a rescheduled appointment see its own slot as free', async () => {
      const t = s.a.accessToken;
      const day = new Date(Date.now() + 13 * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const startsAt = new Date(`${day}T10:00:00+05:30`).toISOString();
      const booked = expectStatus(
        await call('POST', '/appointments', {
          token: t,
          body: { serviceId: s.service.id, startsAt },
          headers: { 'idempotency-key': `ex-${uid}` },
        }),
        201,
      );
      const base = `/appointments/availability?serviceId=${s.service.id}&date=${day}`;
      const without = expectStatus(await call('GET', base, { token: t }), 200).map((x: any) => x.startsAt);
      const withExclude = expectStatus(await call('GET', `${base}&excludeAppointmentId=${booked.id}`, { token: t }), 200).map(
        (x: any) => x.startsAt,
      );
      expect(without.includes(startsAt)).toBe(false);
      expect(withExclude.includes(startsAt)).toBe(true);
      expect((await call('GET', `${base}&excludeAppointmentId=nope`, { token: t })).status).toBe(400);
    });

    it('drives questionnaire, starter kit and AI guardrails from the business category, as data', async () => {
      const pt = s.platformToken;
      const code = `e2e_kit_${uid}`;
      const kit = {
        services: [{ name: 'Kit Consultation', durationMin: 30, priceMinor: 50000, description: 'First visit' }],
        faqs: [{ question: 'Do you take walk-ins?', answer: 'Yes, when a slot is free.' }],
        policies: [{ type: 'cancellation', body: 'Cancel 24 hours ahead.' }],
      };
      // Invalid profiles are rejected.
      const bad = async (body: Record<string, unknown>) =>
        (await call('POST', '/platform/categories', { token: pt, body: { code: `${code}_x`, label: 'X', ...body } })).status;
      expect(await bad({ aiGuardrails: ['astrology'] })).toBe(400);
      expect(await bad({ questionnaireCode: 'no_such_template' })).toBe(400);
      expect(await bad({ starterKit: { services: [{ name: 'A', durationMin: 1 }] } })).toBe(400);
      expect(
        await bad({
          starterKit: {
            faqs: [
              { question: 'Same?', answer: 'a' },
              { question: 'same?', answer: 'b' },
            ],
          },
        }),
      ).toBe(400);

      const category = expectStatus(
        await call('POST', '/platform/categories', {
          token: pt,
          body: {
            code,
            label: `Kit ${uid}`,
            questionnaireCode: 'healthcare_setup',
            aiGuardrails: ['medical_advice'],
            aiInstructions: 'Administrative help only.',
            starterKit: kit,
          },
        }),
        201,
      );
      expect(category.ai_guardrails).toEqual(['medical_advice']);
      expect(
        expectStatus(await call('GET', '/platform/questionnaires/templates', { token: pt }), 200).find(
          (x: any) => x.code === 'healthcare_setup',
        ).category_codes,
      ).toContain(code);

      const biz = expectStatus(
        await call('POST', '/auth/register', {
          body: {
            businessName: `Kit Clinic ${uid}`,
            businessCategory: code,
            email: `kitclinic-${uid}@example.com`,
            phone: '+911234567890',
            address: '2 Main Street',
            password: PASSWORD,
          },
        }),
        201,
      );
      const t = biz.accessToken;
      expect(expectStatus(await call('GET', '/tenant', { token: t }), 200).business_category_label).toBe(`Kit ${uid}`);
      expect(expectStatus(await call('GET', '/questionnaires', { token: t }), 200).code).toBe('healthcare_setup');

      // Starter kit: listed from the category, applied once, never duplicated.
      const before = expectStatus(await call('GET', '/tenant/starter-kit', { token: t }), 200);
      expect(before.services.map((x: any) => [x.name, x.added])).toEqual([['Kit Consultation', false]]);
      const apply = { services: ['kit consultation'], faqs: ['Do you take walk-ins?'], policies: ['cancellation'] };
      expect(expectStatus(await call('POST', '/tenant/starter-kit/apply', { token: t, body: apply }), 201).added).toEqual({
        services: 1,
        faqs: 1,
        policies: 1,
      });
      expect(expectStatus(await call('POST', '/tenant/starter-kit/apply', { token: t, body: apply }), 201).added).toEqual({
        services: 0,
        faqs: 0,
        policies: 0,
      });
      const services = expectStatus(await call('GET', '/services', { token: t }), 200);
      expect(services.map((x: any) => [x.name, x.duration_min, Number(x.price_minor)])).toEqual([['Kit Consultation', 30, 50000]]);
      expect(expectStatus(await call('GET', '/tenant/starter-kit', { token: t }), 200).faqs[0].added).toBe(true);
      expect((await call('POST', '/tenant/starter-kit/apply', { token: t, body: { services: 'all' } })).status).toBe(400);

      // Guardrail from the category: a medical question gets the fixed administrative reply.
      const [employee] = expectStatus(await call('GET', '/ai-employees', { token: t }), 200);
      const medical = expectStatus(
        await call('POST', `/ai-employees/${employee.id}/test`, {
          token: t,
          body: { message: 'Which medicine should I take for this symptom?' },
        }),
        200,
      );
      expect(medical.guardrails).toEqual(['healthcare_administrative_only']);

      // Turning the guardrail off in the category changes behaviour without a deploy.
      expectStatus(await call('PATCH', `/platform/categories/${category.id}`, { token: pt, body: { aiGuardrails: [] } }), 200);
      const after = expectStatus(
        await call('POST', `/ai-employees/${employee.id}/test`, {
          token: t,
          body: { message: 'Which medicine should I take for this symptom?' },
        }),
        200,
      );
      expect((after.guardrails ?? []).includes('healthcare_administrative_only')).toBe(false);

      // Category change by the platform: unknown codes are rejected; the change is audited for the business.
      expect((await call('POST', `/platform/tenants/${biz.tenantId}/category`, { token: pt, body: { categoryCode: 'nope' } })).status).toBe(
        400,
      );
      expect((await call('POST', `/platform/tenants/${biz.tenantId}/category`, { token: t, body: { categoryCode: 'salon' } })).status).toBe(
        401,
      );
      expectStatus(await call('POST', `/platform/tenants/${biz.tenantId}/category`, { token: pt, body: { categoryCode: 'salon' } }), 200);
      expect(expectStatus(await call('GET', '/questionnaires', { token: t }), 200).code).toBe('beauty_setup');
      expect(expectStatus(await call('GET', `/platform/tenants/${biz.tenantId}`, { token: pt }), 200).category_code).toBe('salon');
      const audit = expectStatus(await call('GET', '/audit-logs', { token: t }), 200);
      expect(
        audit.some((a: any) => a.action === 'platform.tenant.category' && a.metadata?.from === code && a.metadata?.to === 'salon'),
      ).toBe(true);
      // Hide the test category from sign-up again (the suite may run against a shared development database).
      expectStatus(await call('PATCH', `/platform/categories/${category.id}`, { token: pt, body: { active: false } }), 200);
      expect(expectStatus(await call('GET', '/public/business-categories'), 200).some((c: any) => c.code === code)).toBe(false);
    });

    it('serves the option lists the backend validates with, to both audiences', async () => {
      expect((await call('GET', '/meta/options')).status).toBe(401);
      const tenantView = expectStatus(await call('GET', '/meta/options', { token: s.a.accessToken }), 200);
      const platformView = expectStatus(await call('GET', '/meta/options', { token: s.platformToken }), 200);
      expect(platformView).toEqual(tenantView);
      expect(tenantView.leadStages.map((o: any) => o.value)).toEqual(['new', 'contacted', 'qualified', 'won', 'lost']);
      expect(tenantView.aiTools.length).toBe(9);
      expect(tenantView.integrationChannels.find((c: any) => c.value === 'payments').providers[0]).toEqual({
        value: 'fake',
        label: 'Fake (testing)',
        simulated: true,
      });
      // The API rejects what the lists do not offer.
      const t = s.a.accessToken;
      expect(tenantView.aiEmployeeTypes).toEqual([{ value: 'receptionist', label: 'AI Receptionist' }]);
      expect((await call('POST', '/ai-employees', { token: t, body: { type: 'astrologer' } })).status).toBe(409);
      expect((await call('PUT', '/integrations/payments', { token: t, body: { provider: 'stripe' } })).status).toBe(400);
    });

    it('edits and removes FAQs and holidays, and answers from business FAQs and policies', async () => {
      const t = s.a.accessToken;
      const faq = expectStatus(
        await call('POST', '/faqs', { token: t, body: { question: 'Is parking free?', answer: 'Yes, two hours.' } }),
        201,
      );
      const edited = expectStatus(
        await call('PATCH', `/faqs/${faq.id}`, { token: t, body: { answer: `Yes, for three hours ${uid}.` } }),
        200,
      );
      expect(edited.question).toBe('Is parking free?');
      expect((await call('PATCH', `/faqs/${faq.id}`, { token: t, body: { answer: '' } })).status).toBe(400);
      expectStatus(await call('PATCH', '/policies/parking', { token: t, body: { body: `Valet parking costs 50 rupees ${uid}.` } }), 200);
      // Business FAQs and the current policy version reach the AI's knowledge search.
      const hits = expectStatus(await call('GET', '/knowledge/test-search?q=parking', { token: t }), 200);
      expect(hits.some((h: any) => h.citation === 'FAQ' && h.content.includes(`three hours ${uid}`))).toBe(true);
      expect(hits.some((h: any) => h.citation === 'Policy: parking' && h.content.includes(`50 rupees ${uid}`))).toBe(true);
      expect(expectStatus(await call('GET', '/knowledge/test-search?q=parking', { token: s.b.accessToken }), 200)).toEqual([]);
      expectStatus(await call('DELETE', `/faqs/${faq.id}`, { token: t }), 200);
      expect((await call('DELETE', `/faqs/${faq.id}`, { token: t })).status).toBe(404);
      expect(expectStatus(await call('GET', '/faqs', { token: t }), 200).some((f: any) => f.id === faq.id)).toBe(false);
      const after = expectStatus(await call('GET', '/knowledge/test-search?q=parking', { token: t }), 200);
      expect(after.some((h: any) => h.citation === 'FAQ' && h.content.includes(uid))).toBe(false);
      expect((await call('PATCH', `/faqs/${faq.id}`, { token: s.b.accessToken, body: { answer: 'x' } })).status).toBe(404);

      const day = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10);
      const holiday = expectStatus(await call('POST', '/holidays', { token: t, body: { date: day, name: 'Founders day' } }), 201);
      expect(expectStatus(await call('PATCH', `/holidays/${holiday.id}`, { token: t, body: { name: 'Founders Day' } }), 200).name).toBe(
        'Founders Day',
      );
      expect((await call('DELETE', `/holidays/${holiday.id}`, { token: s.b.accessToken })).status).toBe(404);
      expectStatus(await call('DELETE', `/holidays/${holiday.id}`, { token: t }), 200);
      expect(expectStatus(await call('GET', '/holidays', { token: t }), 200).some((h: any) => h.id === holiday.id)).toBe(false);
    });

    it('tags customers, reusing tags case-insensitively and dropping unused ones', async () => {
      const t = s.a.accessToken;
      const one = expectStatus(
        await call('POST', '/customers', { token: t, body: { name: 'Tag One', email: `tag1-${uid}@example.com` } }),
        201,
      );
      const two = expectStatus(
        await call('POST', '/customers', { token: t, body: { name: 'Tag Two', email: `tag2-${uid}@example.com` } }),
        201,
      );
      expect(
        expectStatus(await call('PUT', `/customers/${one.id}/tags`, { token: t, body: { tags: ['VIP', ' Regular ', 'vip'] } }), 200).tags,
      ).toEqual(['Regular', 'VIP']);
      expect(expectStatus(await call('PUT', `/customers/${two.id}/tags`, { token: t, body: { tags: ['vip'] } }), 200).tags).toEqual([
        'VIP',
      ]);
      const tags = expectStatus(await call('GET', '/customer-tags', { token: t }), 200);
      expect(tags.find((x: any) => x.name === 'VIP').customers).toBe(2);
      expect(expectStatus(await call('GET', `/customers/${one.id}`, { token: t }), 200).tags).toEqual(['Regular', 'VIP']);
      expect(expectStatus(await call('GET', '/customers', { token: t }), 200).find((c: any) => c.id === two.id).tags).toEqual(['VIP']);
      expectStatus(await call('PUT', `/customers/${one.id}/tags`, { token: t, body: { tags: ['VIP'] } }), 200);
      expect(expectStatus(await call('GET', '/customer-tags', { token: t }), 200).some((x: any) => x.name === 'Regular')).toBe(false);
      expect((await call('PUT', `/customers/${one.id}/tags`, { token: t, body: { tags: 'VIP' } })).status).toBe(400);
      expect((await call('PUT', `/customers/${one.id}/tags`, { token: s.b.accessToken, body: { tags: ['x'] } })).status).toBe(404);
      expect(expectStatus(await call('GET', '/customer-tags', { token: s.b.accessToken }), 200)).toEqual([]);
    });

    it('lets the platform create questionnaire templates and read their versions', async () => {
      const pt = s.platformToken;
      const code = `e2e_q_${uid}`;
      expect((await call('POST', '/platform/questionnaires/templates', { token: pt, body: { code: 'Bad Code', name: 'X' } })).status).toBe(
        400,
      );
      expectStatus(await call('POST', '/platform/questionnaires/templates', { token: pt, body: { code, name: 'E2E editor' } }), 201);
      expect((await call('POST', '/platform/questionnaires/templates', { token: pt, body: { code, name: 'Again' } })).status).toBe(409);
      expect(
        (await call('POST', '/platform/questionnaires/templates', { token: s.a.accessToken, body: { code: `${code}_t`, name: 'X' } }))
          .status,
      ).toBe(401);
      const bad = (q: Record<string, unknown>) =>
        call('POST', `/platform/questionnaires/templates/${code}/versions`, {
          token: pt,
          body: { sections: [{ title: 'A', questions: [{ key: 'a', ...q }] }] },
        });
      expect((await bad({ type: 'slider' })).status).toBe(400);
      expect((await bad({ type: 'select' })).status).toBe(400);
      const v1 = expectStatus(
        await call('POST', `/platform/questionnaires/templates/${code}/versions`, {
          token: pt,
          body: {
            sections: [
              { title: 'About', questions: [{ key: 'size', label: 'Team size', type: 'select', options: ['1-5', '6+'], required: true }] },
            ],
          },
        }),
        201,
      );
      expectStatus(await call('POST', `/platform/questionnaires/versions/${v1.id}/publish`, { token: pt }), 201);
      const detail = expectStatus(await call('GET', `/platform/questionnaires/templates/${code}`, { token: pt }), 200);
      expect(detail.versions.map((v: any) => [v.version, v.status])).toEqual([[1, 'published']]);
      expect(detail.versions[0].sections[0].questions[0].label).toBe('Team size');
      expect((await call('GET', '/platform/questionnaires/templates/nope', { token: pt })).status).toBe(404);
    });

    it('closes a task attempt when the task completes, fails or is cancelled', async () => {
      const t = s.a.accessToken;
      const [employee] = expectStatus(await call('GET', '/ai-employees', { token: t }), 200);
      const run = async (end: string, body: Record<string, unknown> = {}) => {
        const task = expectStatus(
          await call('POST', '/agent-tasks', { token: t, body: { employeeId: employee.id, title: `Attempt ${end} ${uid}` } }),
          201,
        );
        expectStatus(await call('PATCH', `/agent-tasks/${task.id}/transition`, { token: t, body: { status: 'running' } }), 200);
        expectStatus(await call('PATCH', `/agent-tasks/${task.id}/transition`, { token: t, body: { status: end, ...body } }), 200);
        return expectStatus(await call('GET', `/agent-tasks/${task.id}`, { token: t }), 200).attempts;
      };
      const done = await run('completed');
      expect(done.length).toBe(1);
      expect(done[0].status).toBe('completed');
      expect(Boolean(done[0].finished_at)).toBe(true);
      const failed = await run('failed', { failureReason: 'Customer unreachable' });
      expect([failed[0].status, failed[0].error]).toEqual(['failed', 'Customer unreachable']);
      expect((await run('cancelled'))[0].status).toBe('cancelled');
    });
  },
);
