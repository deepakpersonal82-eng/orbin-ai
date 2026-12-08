import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseTtlSeconds, signAccessToken, verifyAccessToken } from '../src/auth/jwt';
import { localDate, localTime, zonedTimeToUtc } from '../src/common/time';
import { ChatMessage, LlmRequest, MockLlmProvider, ToolSpec } from '../src/ai-engine/llm.provider';
import { OpenAiCompatibleProvider, parseToolCalls } from '../src/infrastructure/providers/llm.provider';
import { AI_TOOL_NAMES } from '../src/ai-engine/tool-names';
import { createServer } from 'node:http';
import { chunkText } from '../src/knowledge/knowledge.service';
import { originAllowed } from '../src/public-chat/public-chat-policy.service';
import { validateEnv } from '../src/config/env';
import { reqDay } from '../src/common/validation';
import { ErrorFilter } from '../src/common/http/error.filter';
import { WebhooksService } from '../src/webhooks/webhooks.service';
import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { AuthService } from '../src/auth/auth.service';
import { HealthController } from '../src/health/health.controller';
import { RealtimeController } from '../src/realtime/realtime.controller';
import { createLlmProvider } from '../src/infrastructure/providers/llm.provider';
import { chooseReplyLanguage, detectLanguage, fixedMessage, HANDOVER_REQUEST, MEDICAL_TOPIC } from '../src/ai-engine/language';
import { SmtpClient, buildMessage, parseAddress } from '../src/infrastructure/mail/smtp';
import { MailService, renderMail } from '../src/infrastructure/mail/mail.service';
import { MockMailer, createMailer } from '../src/infrastructure/mail/mailer';
import { createServer as createTcpServer, type Socket } from 'node:net';
import { TLSSocket } from 'node:tls';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SECRET = 'unit-test-secret-that-is-at-least-32-chars';
const claims = { sub: 'u1', email: 'a@example.com', tenantId: 't1', role: 'admin', permissions: ['tenant.read'] };

describe('access tokens', () => {
  it('round-trips and assigns the audience from the role', () => {
    assert.equal(verifyAccessToken(signAccessToken(claims, SECRET, 60), SECRET).aud, 'tenant-api');
    assert.equal(verifyAccessToken(signAccessToken({ ...claims, role: 'super_admin' }, SECRET, 60), SECRET).aud, 'platform-api');
  });
  it('rejects tampered, foreign and expired tokens', () => {
    const token = signAccessToken(claims, SECRET, 60);
    const [h, , sig] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ ...claims, role: 'super_admin', aud: 'platform-api', iss: 'orbin-ai', exp: 9e9 })).toString(
      'base64url',
    );
    assert.throws(() => verifyAccessToken(`${h}.${forged}.${sig}`, SECRET));
    assert.throws(() => verifyAccessToken(token, `${SECRET}x`));
    assert.throws(() => verifyAccessToken(signAccessToken(claims, SECRET, -1), SECRET));
  });
  it('parses TTL strings', () => {
    assert.equal(parseTtlSeconds('15m'), 900);
    assert.equal(parseTtlSeconds('1h'), 3600);
    assert.equal(parseTtlSeconds('45'), 45);
    assert.equal(parseTtlSeconds('nonsense'), 900);
  });
});

describe('time zones', () => {
  it('converts business-local wall time to UTC', () => {
    assert.equal(zonedTimeToUtc('2030-03-04', 9 * 60 + 30, 'Asia/Kolkata').toISOString(), '2030-03-04T04:00:00.000Z');
    assert.equal(zonedTimeToUtc('2030-03-04', 0, 'UTC').toISOString(), '2030-03-04T00:00:00.000Z');
  });
  it('handles daylight-saving offsets', () => {
    assert.equal(zonedTimeToUtc('2030-01-15', 9 * 60, 'America/New_York').toISOString(), '2030-01-15T14:00:00.000Z');
    assert.equal(zonedTimeToUtc('2030-07-15', 9 * 60, 'America/New_York').toISOString(), '2030-07-15T13:00:00.000Z');
  });
});

describe('knowledge chunking', () => {
  it('never drops text, including tokens longer than a chunk', () => {
    const text = `alpha ${'x'.repeat(3000)} beta\ngamma ${'word '.repeat(500)}omega`;
    const chunks = chunkText(text, 1200);
    assert.ok(chunks.every((c) => c.length <= 1200));
    assert.equal(chunks.join('').replace(/\s+/g, ''), text.replace(/\s+/g, ''));
  });
  it('returns nothing for blank input', () => assert.deepEqual(chunkText('   \n  '), []));
});

describe('public chat origins', () => {
  it('accepts full origins or bare hosts and rejects others', () => {
    assert.ok(originAllowed('https://shop.example.com', ['shop.example.com']));
    assert.ok(originAllowed('https://shop.example.com', ['https://shop.example.com/']));
    assert.ok(!originAllowed('https://evil.example.com', ['shop.example.com']));
    assert.ok(!originAllowed(undefined, ['shop.example.com']));
    assert.ok(originAllowed(undefined, []));
  });
});

describe('environment', () => {
  const base = { DATABASE_URL: 'postgres://u:p@localhost:5432/db', JWT_ACCESS_SECRET: SECRET };
  it('parses boolean flags correctly (the string "false" is false)', () => {
    const env = validateEnv({ ...base, JOBS_ENABLED: 'false', SWAGGER_ENABLED: '0', TRUST_PROXY: 'true' });
    assert.equal(env.JOBS_ENABLED, false);
    assert.equal(env.SWAGGER_ENABLED, false);
    assert.equal(env.TRUST_PROXY, true);
    assert.equal(validateEnv(base).JOBS_ENABLED, true);
  });
  it('rejects invalid settings', () => {
    assert.throws(() => validateEnv({ ...base, JOBS_ENABLED: 'maybe' }));
    assert.throws(() => validateEnv({ ...base, JWT_ACCESS_SECRET: 'short' }));
    assert.throws(() => validateEnv({ ...base, JWT_ACCESS_TTL: 'forever' }));
  });
  const production = {
    ...base,
    NODE_ENV: 'production',
    LLM_PROVIDER: 'openai-compatible',
    LLM_API_KEY: 'k',
    LLM_BASE_URL: 'https://llm.example/v1',
    LLM_MODEL: 'm',
    MAIL_PROVIDER: 'smtp',
    SMTP_HOST: 'smtp.example',
    MAIL_FROM: 'ORBIN <no-reply@example.com>',
    APP_PUBLIC_URL: 'https://app.example',
    TELEPHONY_PROVIDER: 'twilio',
    WHATSAPP_PROVIDER: 'whatsapp_cloud',
    STT_PROVIDER: 'whisper',
    TTS_PROVIDER: 'azure_tts',
    CALENDAR_PROVIDER: 'google_calendar',
    PAYMENT_PROVIDER: 'stripe',
  };
  it('keeps one-time tokens out of responses unless explicitly enabled, and never in production', () => {
    assert.equal(validateEnv(base).EXPOSE_DEV_TOKENS, false);
    assert.equal(validateEnv({ ...base, NODE_ENV: 'development', EXPOSE_DEV_TOKENS: 'true' }).EXPOSE_DEV_TOKENS, true);
    assert.equal(validateEnv(production).NODE_ENV, 'production');
    assert.throws(() => validateEnv({ ...production, EXPOSE_DEV_TOKENS: 'true' }), /EXPOSE_DEV_TOKENS/);
  });
  it('requires a real AI provider, real email and the public app URL in production', () => {
    assert.throws(() => validateEnv({ ...production, LLM_PROVIDER: 'mock' }), /LLM_PROVIDER=mock is not allowed/);
    assert.throws(() => validateEnv({ ...production, LLM_API_KEY: '' }), /requires LLM_API_KEY/);
    assert.throws(() => validateEnv({ ...base, LLM_PROVIDER: 'openai-compatible' }), /requires LLM_API_KEY/);
    assert.throws(() => validateEnv({ ...production, MAIL_PROVIDER: 'log' }), /MAIL_PROVIDER=smtp is required/);
    assert.throws(() => validateEnv({ ...production, SMTP_HOST: '' }), /requires SMTP_HOST/);
    assert.throws(() => validateEnv({ ...production, APP_PUBLIC_URL: '' }), /APP_PUBLIC_URL/);
    assert.throws(() => validateEnv({ ...base, MAIL_PROVIDER: 'carrier-pigeon' }));
    // Development keeps working without any of them.
    assert.equal(validateEnv(base).LLM_PROVIDER, 'mock');
    assert.equal(validateEnv(base).MAIL_PROVIDER, 'mock');
    assert.equal(validateEnv(base).RATE_LIMIT_ENABLED, true);
  });
  it('accepts the shipped example files as they are', () => {
    for (const file of ['.env.example', '.env.test.example']) {
      const values: Record<string, string> = {};
      for (const line of readFileSync(join(process.cwd(), file), 'utf8').split(/\r?\n/)) {
        const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
        if (match) values[match[1]] = match[2].replace(/^"(.*)"$/, '$1');
      }
      assert.doesNotThrow(() => validateEnv(values), file);
    }
    assert.equal(validateEnv({ ...base, MAIL_ENCRYPTION_KEY: '' }).MAIL_ENCRYPTION_KEY, undefined);
    assert.throws(() => validateEnv({ ...base, MAIL_ENCRYPTION_KEY: 'too-short' }), /MAIL_ENCRYPTION_KEY/);
  });
  it('never builds the mock LLM in production', () => {
    const previous = { ...process.env };
    try {
      Object.assign(process.env, { NODE_ENV: 'production', LLM_PROVIDER: 'mock' });
      assert.throws(() => createLlmProvider(), /real LLM provider is required/);
      Object.assign(process.env, { NODE_ENV: 'development' });
      assert.equal(createLlmProvider().name, 'mock');
    } finally {
      for (const key of ['NODE_ENV', 'LLM_PROVIDER']) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    }
  });
});

describe('calendar dates', () => {
  it('accepts real dates and rejects impossible ones instead of rolling them over', () => {
    assert.equal(reqDay('2028-02-29', 'date'), '2028-02-29');
    for (const bad of ['2026-02-31', '2026-04-31', '2027-02-29', '2026-13-01', '2026-1-01', 'nope', undefined]) {
      assert.throws(() => reqDay(bad, 'date'), /YYYY-MM-DD/, String(bad));
    }
  });
});

describe('error envelope', () => {
  const run = (exception: unknown) => {
    const sent: { status?: number; body?: any } = {};
    const reply = {
      status(code: number) {
        sent.status = code;
        return reply;
      },
      send(body: unknown) {
        sent.body = body;
        return reply;
      },
    };
    const host = {
      switchToHttp: () => ({ getResponse: () => reply, getRequest: () => ({ method: 'GET', url: '/x', requestId: 'req_1' }) }),
    };
    const filter = new ErrorFilter();
    (filter as any).logger = { error: () => undefined }; // keep test output quiet
    filter.catch(exception, host as any);
    return sent;
  };
  it('keeps the code and message of intentional 5xx errors', () => {
    const sent = run(
      new ServiceUnavailableException({ code: 'AI_PROVIDER_UNAVAILABLE', message: 'The AI provider is unavailable; please retry' }),
    );
    assert.equal(sent.status, 503);
    assert.deepEqual(sent.body.error, {
      code: 'AI_PROVIDER_UNAVAILABLE',
      message: 'The AI provider is unavailable; please retry',
      requestId: 'req_1',
    });
  });
  it('hides the details of unexpected errors', () => {
    const sent = run(Object.assign(new Error('connect ECONNREFUSED 10.0.0.5:5432'), { details: 'secret' }));
    assert.equal(sent.status, 500);
    assert.deepEqual(sent.body.error, { code: 'INTERNAL_ERROR', message: 'Internal server error', requestId: 'req_1' });
  });
  it('maps client-caused PostgreSQL errors to 4xx', () => {
    assert.equal(run(Object.assign(new Error('dup'), { code: '23505' })).status, 409);
  });
});

describe('webhook signatures', () => {
  it('rejects a non-ASCII signature as invalid instead of crashing', async () => {
    const previous = process.env.WEBHOOK_SECRET;
    process.env.WEBHOOK_SECRET = 'unit-test-webhook-secret-of-32-characters';
    try {
      const service = new WebhooksService({} as any);
      // 64 characters but 128 bytes: a character-length check alone would pass it on to timingSafeEqual.
      await assert.rejects(
        service.receive('fakepay', { eventId: 'e1' }, Buffer.from('{"eventId":"e1"}'), 'é'.repeat(64)),
        UnauthorizedException,
      );
    } finally {
      if (previous === undefined) delete process.env.WEBHOOK_SECRET;
      else process.env.WEBHOOK_SECRET = previous;
    }
  });
});

describe('one-time token exposure', () => {
  const service = (env: Record<string, unknown>) => new AuthService({} as any, { get: (key: string) => env[key] } as any, {} as any);
  it('echoes tokens only when EXPOSE_DEV_TOKENS is on outside production', () => {
    assert.equal(service({ NODE_ENV: 'development' }).devToken('t'), undefined);
    assert.equal(service({ NODE_ENV: 'development', EXPOSE_DEV_TOKENS: false }).devToken('t'), undefined);
    assert.equal(service({ NODE_ENV: 'test', EXPOSE_DEV_TOKENS: true }).devToken('t'), 't');
    assert.equal(service({ NODE_ENV: 'production', EXPOSE_DEV_TOKENS: true }).devToken('t'), undefined);
  });
});

describe('health readiness', () => {
  it('does not put database error text in the public response', async () => {
    const controller = new HealthController({
      ping: async () => {
        throw new Error('connect ECONNREFUSED 10.1.2.3:5432 password authentication failed');
      },
    } as any);
    (controller as any).logger = { error: () => undefined };
    await assert.rejects(controller.ready(), (error: any) => {
      assert.ok(error instanceof ServiceUnavailableException);
      assert.deepEqual(error.getResponse(), { code: 'DATABASE_NOT_READY', message: 'Database readiness check failed' });
      return true;
    });
  });
});

describe('server-sent event streams', () => {
  const controller = new RealtimeController({ asTenant: (_t: string, work: () => Promise<unknown>) => work() } as any);
  const collect = (endsAt: number, extra: Record<string, unknown> = {}) =>
    new Promise<Array<{ type?: string }>>((resolve, reject) => {
      const events: Array<{ type?: string }> = [];
      const timer = setTimeout(() => reject(new Error('stream did not end')), 2000);
      (controller as any)
        .poll('t1', { endsAt, ...extra }, async () => [1])
        .subscribe({
          next: (e: any) => events.push(e),
          error: reject,
          complete: () => {
            clearTimeout(timer);
            resolve(events);
          },
        });
    });
  it('ends immediately when the credential has already expired', async () => {
    assert.deepEqual(await collect(Date.now() - 1), []);
  });
  it('ends with an "expired" event when the credential expires mid-stream', async () => {
    const events = await collect(Date.now() + 100);
    assert.deepEqual(
      events.map((e) => e.type ?? 'data'),
      ['data', 'expired'],
    );
  });
  it('ends with a "revoked" event, without sending data, once access has been withdrawn', async () => {
    const events = await collect(Date.now() + 60000, { stillAllowed: async () => false, recheckMs: 0 });
    assert.deepEqual(
      events.map((e) => e.type ?? 'data'),
      ['revoked'],
    );
  });
  it('keeps streaming while access is still valid', async () => {
    let checks = 0;
    const events = await collect(Date.now() + 100, {
      stillAllowed: async () => {
        checks++;
        return true;
      },
      recheckMs: 0,
    });
    assert.deepEqual(
      events.map((e) => e.type ?? 'data'),
      ['data', 'expired'],
    );
    assert.equal(checks, 1);
  });
  it('stops at the token expiry for the tenant stream and the session expiry for the public stream', async () => {
    const tenant = controller.stream({ user: { tenantId: 't1', exp: Math.floor(Date.now() / 1000) - 1 } });
    const pub = controller.publicStream('s1', {
      chatSession: { tenant_id: 't1', conversation_id: 'c1', expires_at: new Date(Date.now() - 1000) },
    });
    for (const stream of [tenant, pub]) {
      await new Promise<void>((resolve, reject) =>
        stream.subscribe({ next: () => reject(new Error('emitted after expiry')), error: reject, complete: resolve }),
      );
    }
  });
});

describe('local time helpers', () => {
  it('formats an instant as wall-clock time and date in a time zone', () => {
    const instant = new Date('2026-12-15T04:30:00Z'); // 10:00 in Kolkata (UTC+05:30)
    assert.equal(localTime(instant, 'Asia/Kolkata'), '10:00');
    assert.equal(localDate(instant, 'Asia/Kolkata'), '2026-12-15');
    assert.equal(localDate(new Date('2026-12-15T20:00:00Z'), 'Asia/Kolkata'), '2026-12-16');
    assert.equal(localTime(new Date('2026-12-15T00:00:00Z'), 'UTC'), '00:00');
  });
});

describe('mock AI receptionist', () => {
  const tools: ToolSpec[] = AI_TOOL_NAMES.map((name) => ({ name, description: name, parameters: {} }));
  const info = {
    name: 'Alpha',
    timezone: 'Asia/Kolkata',
    today: '2026-12-05',
    locations: [{ name: 'Main', address: '1 Main Street', timezone: 'Asia/Kolkata' }],
    hours: [
      { weekday: 1, closed: false, open: '09:00', close: '17:00' },
      { weekday: 0, closed: true, open: null, close: null },
    ],
    services: [
      { id: 's-cut', name: 'Haircut', price: 'INR 600.00', durationMin: 30 },
      { id: 's-beard', name: 'Beard Trim', price: null, durationMin: 15 },
    ],
    upcomingHolidays: [],
  };
  const mock = new MockLlmProvider();
  const ask = (messages: ChatMessage[], offered = tools) =>
    mock.chat({ system: '', messages, tools: offered, businessName: 'Alpha' } as LlmRequest);
  /** Runs the mock against scripted tool results until it answers, returning the answer and the tools it called. */
  const converse = async (history: ChatMessage[], results: Record<string, unknown>, offered = tools) => {
    const messages = [...history];
    const calls: Array<{ name: string; arguments: Record<string, unknown> }> = [];
    for (let i = 0; i < 6; i++) {
      const response = await ask(messages, offered);
      if (!response.toolCalls.length) return { text: response.text, calls };
      messages.push({ role: 'assistant', content: '', toolCalls: response.toolCalls });
      for (const call of response.toolCalls) {
        calls.push({ name: call.name, arguments: call.arguments });
        messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: JSON.stringify(results[call.name] ?? {}) });
      }
    }
    throw new Error('mock did not finish');
  };
  const slots = { slots: [{ time: '09:00' }, { time: '09:30' }, { time: '10:00' }] };

  it('hands over only through the tool it is offered', async () => {
    const offered = await converse([{ role: 'user', content: 'Can I talk to a human?' }], {});
    assert.deepEqual(
      offered.calls.map((c) => c.name),
      ['handover_to_human'],
    );
    const notOffered = await converse([{ role: 'user', content: 'Can I talk to a human?' }], {}, []);
    assert.deepEqual(notOffered.calls, []);
  });

  it('answers hours, services and address from business info', async () => {
    const hours = await converse([{ role: 'user', content: 'What are your opening hours?' }], { get_business_info: info });
    assert.match(hours.text, /Mon 09:00-17:00/);
    assert.match(hours.text, /Sun closed/);
    const services = await converse([{ role: 'user', content: 'What services do you offer and where are you located?' }], {
      get_business_info: info,
    });
    assert.match(services.text, /Haircut \(INR 600.00, 30 min\)/);
    assert.match(services.text, /1 Main Street/);
  });

  it('collects booking details over several turns and books only when everything is known', async () => {
    const history: ChatMessage[] = [];
    const turn = async (text: string, results: Record<string, unknown>) => {
      history.push({ role: 'user', content: text });
      const reply = await converse(history, { get_business_info: info, check_availability: slots, ...results });
      history.push({ role: 'assistant', content: reply.text });
      return reply;
    };
    assert.match((await turn('I want to book an appointment', {})).text, /^To book, which service/);
    assert.match((await turn('Haircut please', {})).text, /which date/);
    assert.match((await turn('tomorrow', {})).text, /Available times: 09:00, 09:30, 10:00/);
    const askContact = await turn('10am', {});
    assert.match(askContact.text, /please share your name/);
    assert.deepEqual(askContact.calls.find((c) => c.name === 'check_availability')?.arguments, { serviceId: 's-cut', date: '2026-12-06' });
    const booked = await turn('My name is Asha Rao and my email is asha@example.com', {
      book_appointment: { booked: true, status: 'confirmed', appointmentId: 'abcdef12-0000' },
    });
    assert.deepEqual(booked.calls.at(-1), {
      name: 'book_appointment',
      arguments: { serviceId: 's-cut', date: '2026-12-06', time: '10:00', customerName: 'Asha Rao', email: 'asha@example.com' },
    });
    assert.match(booked.text, /Your Haircut on 2026-12-06 at 10:00 is confirmed\. Reference: abcdef12/);
    // A finished booking does not leak its details into the next request.
    assert.match((await turn('Thanks! Can I book another one?', {})).text, /^To book, which service/);
  });

  it('offers other times for a taken slot and never claims an unconfirmed booking', async () => {
    const message: ChatMessage[] = [{ role: 'user', content: 'Book a Haircut on 2026-12-10 at 11:00, name: Ravi, phone +91 98765 43210' }];
    const unavailable = await converse(message, { get_business_info: info, check_availability: slots });
    assert.match(unavailable.text, /11:00 is not available on 2026-12-10\. Available times: 09:00/);
    assert.equal(
      unavailable.calls.some((c) => c.name === 'book_appointment'),
      false,
    );
    const takenMeanwhile = await converse(
      [{ role: 'user', content: 'Book a Haircut on 2026-12-10 at 09:30, name: Ravi, phone +91 98765 43210' }],
      {
        get_business_info: info,
        check_availability: slots,
        book_appointment: { booked: false, reason: 'SLOT_UNAVAILABLE', alternatives: ['10:00'] },
      },
    );
    assert.equal(takenMeanwhile.calls.at(-1)?.arguments.phone, '+919876543210');
    assert.match(takenMeanwhile.text, /was just taken\. Available times: 10:00/);
    const dryRun = await converse([{ role: 'user', content: 'Book a Haircut on 2026-12-10 at 09:30, name: Ravi, phone +91 98765 43210' }], {
      get_business_info: info,
      check_availability: slots,
      book_appointment: { booked: false, dryRun: true },
    });
    assert.match(dryRun.text, /Test mode: no appointment was created/);
    const noSlots = await converse([{ role: 'user', content: 'Is a Haircut available on 2026-12-25?' }], {
      get_business_info: info,
      check_availability: { slots: [] },
    });
    assert.match(noSlots.text, /no free Haircut slots on 2026-12-25/);
  });

  it('only checks availability when booking is not allowed', async () => {
    const offered = tools.filter((t) => t.name !== 'book_appointment');
    const reply = await converse(
      [{ role: 'user', content: 'Book a Haircut on 2026-12-10 at 09:30, my name is Ravi, email r@example.com' }],
      { get_business_info: info, check_availability: slots },
      offered,
    );
    assert.match(reply.text, /Please contact us to complete the booking/);
    assert.equal(
      reply.calls.some((c) => c.name === 'book_appointment'),
      false,
    );
  });
});

describe('OpenAI-compatible provider', () => {
  it('parses tool calls and turns malformed arguments into an empty object', () => {
    assert.deepEqual(
      parseToolCalls([
        { id: 'a', type: 'function', function: { name: 'check_availability', arguments: '{"date":"2026-12-10"}' } },
        { id: 'b', type: 'function', function: { name: 'book_appointment', arguments: '{not json' } },
        { type: 'function', function: { name: 'get_business_info', arguments: '[1]' } },
        { id: 'x', type: 'function', function: {} },
      ]),
      [
        { id: 'a', name: 'check_availability', arguments: { date: '2026-12-10' } },
        { id: 'b', name: 'book_appointment', arguments: {} },
        { id: 'call_2', name: 'get_business_info', arguments: {} },
      ],
    );
    assert.deepEqual(parseToolCalls(undefined), []);
  });

  it('sends tools and the tool-call conversation in Chat Completions format', async () => {
    const bodies: any[] = [];
    let status = 200;
    const server = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        bodies.push({ auth: req.headers.authorization, url: req.url, body: JSON.parse(raw) });
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: null,
                  tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_business_info', arguments: '{}' } }],
                },
              },
            ],
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const { port } = server.address() as { port: number };
      const provider = new OpenAiCompatibleProvider(`http://127.0.0.1:${port}/v1/`, 'key-1', 'model-x', 5000, 300);
      const response = await provider.chat({
        system: 'be helpful',
        tools: [{ name: 'get_business_info', description: 'info', parameters: { type: 'object', properties: {} } }],
        messages: [
          { role: 'user', content: 'hours?' },
          { role: 'assistant', content: '', toolCalls: [{ id: 'c0', name: 'search_knowledge', arguments: { query: 'hours' } }] },
          { role: 'tool', toolCallId: 'c0', name: 'search_knowledge', content: '{"results":[]}' },
        ],
      });
      assert.deepEqual(response, { text: '', language: 'en', toolCalls: [{ id: 'c1', name: 'get_business_info', arguments: {} }] });
      const sent = bodies[0];
      assert.equal(sent.url, '/v1/chat/completions');
      assert.equal(sent.auth, 'Bearer key-1');
      assert.equal(sent.body.model, 'model-x');
      assert.equal(sent.body.max_tokens, 300);
      assert.equal(sent.body.tool_choice, 'auto');
      assert.deepEqual(sent.body.tools, [
        { type: 'function', function: { name: 'get_business_info', description: 'info', parameters: { type: 'object', properties: {} } } },
      ]);
      assert.deepEqual(sent.body.messages, [
        { role: 'system', content: 'be helpful' },
        { role: 'user', content: 'hours?' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [{ id: 'c0', type: 'function', function: { name: 'search_knowledge', arguments: '{"query":"hours"}' } }],
        },
        { role: 'tool', tool_call_id: 'c0', content: '{"results":[]}' },
      ]);
      // No tools: none are sent, and no tool_choice either.
      await provider.chat({ system: '', tools: [], messages: [{ role: 'user', content: 'hi' }] });
      assert.equal('tools' in bodies[1].body || 'tool_choice' in bodies[1].body, false);
      status = 500;
      await assert.rejects(
        provider.chat({ system: '', tools: [], messages: [{ role: 'user', content: 'hi' }] }),
        /LLM provider failed: 500/,
      );
    } finally {
      server.close();
    }
  });
});

describe('customer languages', () => {
  it('detects the language from the script, or from common words for Latin script', () => {
    assert.equal(detectLanguage('मुझे कल का अपॉइंटमेंट चाहिए'), 'hi');
    assert.equal(detectLanguage('मला उद्या भेट हवी आहे', ['en', 'mr']), 'mr'); // Devanagari: the business's language wins
    assert.equal(detectLanguage('أريد حجز موعد'), 'ar');
    assert.equal(detectLanguage('நாளை சந்திப்பு வேண்டும்'), 'ta');
    assert.equal(detectLanguage('Hola, quiero reservar una cita para mañana'), 'es');
    assert.equal(detectLanguage('Bonjour, je voudrais un rendez-vous demain'), 'fr');
    assert.equal(detectLanguage('Hallo, ich möchte morgen einen Termin buchen'), 'de');
    assert.equal(detectLanguage('Mujhe kal appointment chahiye, kitna time lagega?'), 'hi');
    assert.equal(detectLanguage('I want to book a haircut please'), 'en');
    assert.equal(detectLanguage('10:00'), undefined);
  });
  it("answers in the customer's language only when the business supports it", () => {
    assert.equal(chooseReplyLanguage('hi', ['en', 'hi']), 'hi');
    assert.equal(chooseReplyLanguage('es', ['en', 'hi']), 'en');
    assert.equal(chooseReplyLanguage('pt', ['pt-BR', 'en']), 'pt-BR');
    assert.equal(chooseReplyLanguage(undefined, ['hi', 'en']), 'hi');
    assert.equal(chooseReplyLanguage('fr', []), 'en');
  });
  it('translates the fixed messages and recognises requests for a person in several languages', () => {
    assert.equal(fixedMessage('handover', 'hi'), 'हमारी टीम का कोई सदस्य जल्द ही आपको जवाब देगा।');
    assert.equal(fixedMessage('handover', 'es-MX'), 'Un miembro del equipo le responderá en breve.');
    assert.equal(fixedMessage('handover', 'xx'), 'A team member will respond shortly.');
    for (const text of [
      'Can I talk to a human?',
      'मुझे किसी इंसान से बात करनी है',
      'Quiero hablar con un humano',
      'Je veux parler à un conseiller',
      'أريد التحدث مع موظف',
    ])
      assert.ok(HANDOVER_REQUEST.test(text), text);
    assert.equal(HANDOVER_REQUEST.test('I want to book a haircut'), false);
    assert.ok(MEDICAL_TOPIC.test('मुझे कौन सी दवा लेनी चाहिए?'));
    assert.ok(MEDICAL_TOPIC.test('¿Qué tratamiento necesito?'));
  });
});

/** A small SMTP server speaking the real protocol, recording what it receives. */
async function fakeSmtp(options: { starttls?: boolean; auth?: boolean; rejectRcpt?: boolean } = {}) {
  const key = readFileSync(join(process.cwd(), 'test', 'fixtures', 'smtp-test.key'));
  const cert = readFileSync(join(process.cwd(), 'test', 'fixtures', 'smtp-test.crt'));
  const received = { commands: [] as string[], data: '', auth: '', tls: false };
  const server = createTcpServer((plain) => {
    let socket: Socket = plain;
    let buffer = '';
    let inData = false;
    const write = (line: string) => socket.write(`${line}\r\n`);
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      for (;;) {
        if (inData) {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end < 0) return;
          received.data = buffer.slice(0, end);
          buffer = buffer.slice(end + 5);
          inData = false;
          write('250 queued');
          continue;
        }
        const eol = buffer.indexOf('\r\n');
        if (eol < 0) return;
        const line = buffer.slice(0, eol);
        buffer = buffer.slice(eol + 2);
        received.commands.push(line.startsWith('AUTH') ? 'AUTH ***' : line);
        const verb = line.split(' ')[0].toUpperCase();
        if (verb === 'EHLO') {
          const lines = ['fake.local'];
          if (options.starttls && !received.tls) lines.push('STARTTLS');
          if (options.auth) lines.push('AUTH PLAIN LOGIN');
          lines.push('8BITMIME');
          lines.forEach((l, i) => write(`250${i === lines.length - 1 ? ' ' : '-'}${l}`));
        } else if (verb === 'STARTTLS') {
          write('220 go ahead');
          plain.removeListener('data', onData);
          const secure = new TLSSocket(plain, { isServer: true, key, cert });
          socket = secure;
          received.tls = true;
          secure.on('data', onData);
        } else if (verb === 'AUTH') {
          received.auth = Buffer.from(line.split(' ')[2] ?? '', 'base64').toString('utf8');
          write('235 authenticated');
        } else if (verb === 'MAIL') write('250 ok');
        else if (verb === 'RCPT') write(options.rejectRcpt ? '550 no such user' : '250 ok');
        else if (verb === 'DATA') {
          inData = true;
          write('354 end with .');
        } else if (verb === 'QUIT') {
          write('221 bye');
          socket.end();
        } else write('502 unknown');
      }
    };
    plain.on('data', onData);
    plain.on('error', () => undefined);
    write('220 fake ESMTP');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  return { port: (server.address() as { port: number }).port, received, ca: cert, close: () => server.close() };
}

const decodeBody = (data: string) => Buffer.from(data.split('\r\n\r\n')[1].replace(/\r\n/g, ''), 'base64').toString('utf8');

describe('SMTP email delivery', () => {
  const base = { host: 'localhost', secure: false, from: 'ORBIN <no-reply@orbin.test>', timeoutMs: 5000 };
  const message = { to: 'asha@example.com', subject: 'Réinitialiser — reset', text: 'Hello\n.leading dot line\nnamaste नमस्ते' };

  it('upgrades with STARTTLS, authenticates and sends a UTF-8 message', async () => {
    const smtp = await fakeSmtp({ starttls: true, auth: true });
    try {
      await new SmtpClient({ ...base, port: smtp.port, requireTls: true, user: 'mailer', pass: 's3cret', tls: { ca: smtp.ca } }).send(
        message,
      );
      assert.equal(smtp.received.tls, true);
      assert.equal(smtp.received.auth, '\u0000mailer\u0000s3cret');
      assert.deepEqual(
        smtp.received.commands.filter((c) => /^(MAIL|RCPT|STARTTLS)/.test(c)),
        ['STARTTLS', 'MAIL FROM:<no-reply@orbin.test>', 'RCPT TO:<asha@example.com>'],
      );
      assert.match(smtp.received.data, /^From: ORBIN <no-reply@orbin.test>\r\n/);
      assert.match(smtp.received.data, /\r\nSubject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=\r\n/);
      assert.equal(decodeBody(smtp.received.data), message.text);
    } finally {
      smtp.close();
    }
  });

  it('refuses to send over an unencrypted connection when TLS is required, and never sends credentials in clear text', async () => {
    const smtp = await fakeSmtp({ auth: true });
    try {
      await assert.rejects(new SmtpClient({ ...base, port: smtp.port, requireTls: true }).send(message), /does not offer STARTTLS/);
      await assert.rejects(
        new SmtpClient({ ...base, port: smtp.port, requireTls: false, user: 'u', pass: 'p' }).send(message),
        /unencrypted/,
      );
      assert.equal(smtp.received.auth, '');
      // Without credentials and with TLS explicitly optional (a local relay), plain delivery works.
      await new SmtpClient({ ...base, port: smtp.port, requireTls: false }).send(message);
      assert.equal(decodeBody(smtp.received.data), message.text);
    } finally {
      smtp.close();
    }
  });

  it('rejects header injection and reports SMTP errors without the server text', async () => {
    const smtp = await fakeSmtp({ rejectRcpt: true });
    try {
      await assert.rejects(
        new SmtpClient({ ...base, port: smtp.port, requireTls: false }).send({ ...message, to: 'a@example.com\r\nBcc: x@example.com' }),
        /Invalid email recipient/,
      );
      await assert.rejects(
        new SmtpClient({ ...base, port: smtp.port, requireTls: false }).send({ ...message, subject: 'Hi\r\nBcc: x@example.com' }),
        /Invalid email subject/,
      );
      await assert.rejects(
        new SmtpClient({ ...base, port: smtp.port, requireTls: false }).send(message),
        /^Error: SMTP server replied 550, expected 250\/251$/,
      );
      await assert.rejects(new SmtpClient({ ...base, port: 1, requireTls: false, timeoutMs: 2000 }).send(message));
    } finally {
      smtp.close();
    }
  });

  it('builds messages whose body lines cannot be mistaken for the end of data', () => {
    const raw = buildMessage('a@orbin.test', { to: 'b@example.com', subject: 'x', text: '.\r\n.\n'.repeat(50) });
    assert.ok(raw.split('\r\n').every((line) => !line.startsWith('.') && line.length <= 998));
    assert.equal(parseAddress('Name <x@example.com>'), 'x@example.com');
    assert.throws(() => parseAddress('not an address'));
  });

  it('selects the mailer from MAIL_PROVIDER', () => {
    assert.equal(createMailer({ MAIL_PROVIDER: 'smtp', SMTP_HOST: 'h', MAIL_FROM: 'a@b.co' }).name, 'smtp');
    assert.equal(createMailer({ MAIL_PROVIDER: 'log' }).name, 'log');
    assert.equal(createMailer({}).name, 'mock');
  });
});

describe('queued email', () => {
  const config = { get: (key: string) => ({ APP_PUBLIC_URL: 'https://app.example/' })[key], getOrThrow: () => SECRET } as any;
  it('seals the message (it contains one-time tokens) and detects tampering', () => {
    const service = new MailService(new MockMailer(), config);
    const sealed = service.seal({ to: 'a@example.com', subject: 's', text: 'token=abc' });
    assert.equal(sealed.includes('abc'), false);
    assert.deepEqual(service.open(sealed), { to: 'a@example.com', subject: 's', text: 'token=abc' });
    const [iv, tag, data] = sealed.split('.');
    const flipped = Buffer.from(data, 'base64');
    flipped[0] ^= 1;
    assert.throws(() => service.open([iv, tag, flipped.toString('base64')].join('.')));
    // A different key cannot open it.
    const other = new MailService(new MockMailer(), { ...config, getOrThrow: () => `${SECRET}-other` });
    assert.throws(() => other.open(sealed));
  });
  it('renders links to the web app with the token encoded', () => {
    const mail = renderMail({ kind: 'reset_password', token: 'a+b/c=' }, 'https://app.example/');
    assert.match(mail.text, /https:\/\/app\.example\/reset-password\?token=a%2Bb%2Fc%3D/);
    assert.match(renderMail({ kind: 'customer_code', code: '123456', businessName: 'Alpha' }, 'x').text, /123456/);
  });
});

describe('OpenAI-compatible provider resilience', () => {
  const serve = async (handler: (body: any, attempt: number) => { status: number; body: unknown; headers?: Record<string, string> }) => {
    const bodies: any[] = [];
    const server = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        bodies.push(JSON.parse(raw));
        const out = handler(bodies.at(-1), bodies.length);
        res.writeHead(out.status, { 'content-type': 'application/json', ...out.headers });
        res.end(JSON.stringify(out.body));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, bodies, close: () => server.close() };
  };
  const ok = { status: 200, body: { choices: [{ message: { content: 'hi' } }] } };
  const ask = { system: 's', tools: [], messages: [{ role: 'user' as const, content: 'x' }] };

  it('retries a rate-limited request after Retry-After', async () => {
    const fake = await serve((_b, attempt) =>
      attempt === 1 ? { status: 429, body: { error: 'slow down' }, headers: { 'retry-after': '1' } } : ok,
    );
    try {
      const started = Date.now();
      assert.equal((await new OpenAiCompatibleProvider(fake.url, 'k', 'm', 5000, 100, 1).chat(ask)).text, 'hi');
      assert.equal(fake.bodies.length, 2);
      assert.ok(Date.now() - started >= 900);
      // With retries disabled the 429 is final.
      fake.bodies.length = 0;
      const once = await serve(() => ({ status: 429, body: {} }));
      try {
        await assert.rejects(new OpenAiCompatibleProvider(once.url, 'k', 'm', 5000, 100, 0).chat(ask), /LLM provider failed: 429/);
        assert.equal(once.bodies.length, 1);
      } finally {
        once.close();
      }
    } finally {
      fake.close();
    }
  });

  it('adapts to models that reject max_tokens or a custom temperature', async () => {
    const fake = await serve((body) => {
      if ('max_tokens' in body)
        return { status: 400, body: { error: { message: "Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens' instead." } } };
      if ('temperature' in body)
        return { status: 400, body: { error: { message: "Unsupported value: 'temperature' does not support 0" } } };
      return ok;
    });
    try {
      const provider = new OpenAiCompatibleProvider(fake.url, 'k', 'm', 5000, 123, 0);
      assert.equal((await provider.chat(ask)).text, 'hi');
      assert.equal(fake.bodies.at(-1).max_completion_tokens, 123);
      // The adjustment is remembered: the next call is right the first time.
      const before = fake.bodies.length;
      await provider.chat(ask);
      assert.equal(fake.bodies.length - before, 1);
    } finally {
      fake.close();
    }
  });

  it('fails after a timeout instead of hanging', async () => {
    const server = createServer(() => undefined); // never answers
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      await assert.rejects(new OpenAiCompatibleProvider(url, 'k', 'm', 300, 100, 0).chat(ask), /LLM provider request failed/);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});

describe('mock AI receptionist: cancelling and rescheduling', () => {
  const tools: ToolSpec[] = AI_TOOL_NAMES.map((name) => ({ name, description: name, parameters: {} }));
  const mock = new MockLlmProvider();
  const mine = {
    appointments: [
      { appointmentId: 'apt-1', serviceId: 's-cut', service: 'Haircut', date: '2026-12-15', time: '10:00', status: 'confirmed' },
    ],
  };
  const run = async (history: ChatMessage[], results: Record<string, unknown>) => {
    const messages = [...history];
    const calls: Array<{ name: string; arguments: Record<string, unknown> }> = [];
    for (let i = 0; i < 8; i++) {
      const response = await mock.chat({ system: '', messages, tools } as LlmRequest);
      if (!response.toolCalls.length) return { text: response.text, calls };
      messages.push({ role: 'assistant', content: '', toolCalls: response.toolCalls });
      for (const call of response.toolCalls) {
        calls.push({ name: call.name, arguments: call.arguments });
        messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: JSON.stringify(results[call.name] ?? {}) });
      }
    }
    throw new Error('mock did not finish');
  };

  it('asks for confirmation, then cancels on YES', async () => {
    const history: ChatMessage[] = [{ role: 'user', content: 'Please cancel my appointment' }];
    const first = await run(history, { find_my_appointments: mine, cancel_appointment: { needsConfirmation: true } });
    assert.deepEqual(first.calls.at(-1), { name: 'cancel_appointment', arguments: { appointmentId: 'apt-1' } });
    assert.equal(first.text, 'To cancel your Haircut on 2026-12-15 at 10:00, reply YES to confirm.');
    history.push({ role: 'assistant', content: first.text }, { role: 'user', content: 'yes' });
    const second = await run(history, { find_my_appointments: mine, cancel_appointment: { cancelled: true } });
    assert.deepEqual(second.calls.at(-1), { name: 'cancel_appointment', arguments: { appointmentId: 'apt-1', confirm: true } });
    assert.equal(second.text, 'Your Haircut on 2026-12-15 at 10:00 has been cancelled.');
  });

  it('verifies the customer by email code when the appointment was booked elsewhere', async () => {
    const history: ChatMessage[] = [{ role: 'user', content: 'I need to cancel my booking' }];
    const none = { appointments: [] };
    assert.match((await run(history, { find_my_appointments: none })).text, /share the email address/);
    history.push({ role: 'assistant', content: 'To cancel, I first need to verify you. Please share the email address you booked with.' });
    history.push({ role: 'user', content: 'it is asha@example.com' });
    const sent = await run(history, { find_my_appointments: none, verify_customer: { sent: true } });
    assert.deepEqual(sent.calls.at(-1), { name: 'verify_customer', arguments: { email: 'asha@example.com' } });
    assert.match(sent.text, /enter the 6-digit code/);
    history.push({ role: 'assistant', content: sent.text }, { role: 'user', content: '482913' });
    const verified = await run(history, {
      verify_customer: { verified: true },
      find_my_appointments: mine,
      cancel_appointment: { needsConfirmation: true },
    });
    assert.deepEqual(
      verified.calls.map((c) => c.name),
      ['verify_customer', 'find_my_appointments', 'cancel_appointment'],
    );
    assert.deepEqual(verified.calls[0].arguments, { email: 'asha@example.com', code: '482913' });
    assert.match(verified.text, /reply YES to confirm/);
  });

  it('proposes a new time and moves the appointment after confirmation', async () => {
    const history: ChatMessage[] = [{ role: 'user', content: 'Can I move my 10:00 haircut to 11:30?' }];
    const first = await run(history, { find_my_appointments: mine, reschedule_appointment: { needsConfirmation: true } });
    assert.deepEqual(first.calls.at(-1)?.arguments, { appointmentId: 'apt-1', date: '2026-12-15', time: '11:30' });
    assert.equal(first.text, 'To reschedule your Haircut on 2026-12-15 at 10:00 to 2026-12-15 at 11:30, reply YES to confirm.');
    history.push({ role: 'assistant', content: first.text }, { role: 'user', content: 'Yes please' });
    const second = await run(history, { find_my_appointments: mine, reschedule_appointment: { rescheduled: true } });
    assert.deepEqual(second.calls.at(-1)?.arguments, { appointmentId: 'apt-1', date: '2026-12-15', time: '11:30', confirm: true });
    assert.equal(second.text, 'Your Haircut is now on 2026-12-15 at 11:30.');
  });
});
