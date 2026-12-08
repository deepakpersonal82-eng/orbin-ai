import { HttpException, NotFoundException } from '@nestjs/common';
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { DatabaseService, Queryable } from '../database/client';
import type { KnowledgeService } from '../knowledge/knowledge.service';
import { lockTenantBookings, type AppointmentsService } from '../appointments/appointments.service';
import type { MailService } from '../infrastructure/mail/mail.service';
import type { RateLimitService } from '../common/rate-limit/rate-limit';
import { isUuid, reqDay } from '../common/validation';
import { localDate, localTime } from '../common/time';
import type { ToolSpec } from './llm.provider';
import { AI_TOOL_NAMES, type AiToolName } from './tool-names';

export type ToolContext = {
  tenantId: string;
  employeeId: string;
  conversationId?: string;
  mode: 'test' | 'public_chat' | 'approved_action';
};
export type ToolDefinition = ToolSpec & {
  name: AiToolName;
  execute: (input: Record<string, unknown>, context: ToolContext) => Promise<unknown>;
};
export type ToolDependencies = {
  db: DatabaseService;
  knowledge: KnowledgeService;
  appointments: AppointmentsService;
  mail: MailService;
  rateLimits: RateLimitService;
};

/** Raised for invalid tool input; its message is shown to the model so it can correct the call. */
export class ToolInputError extends Error {}

/** Bookings one public chat conversation may create, so an anonymous visitor (or a looping model) cannot fill the calendar. */
export const MAX_AI_BOOKINGS_PER_CONVERSATION = 2;
const MAX_SLOTS_RETURNED = 40;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const PHONE = /^\+?\d[\d\s-]{5,18}\d$/;
/** How long a proposed cancellation or reschedule waits for the customer's confirmation. */
const CONFIRMATION_TTL_MINUTES = 15;
/** How long a verified identity lets the chat manage the customer's appointments. */
const VERIFICATION_VALID_HOURS = 24;
const CODE_TTL_MINUTES = 10;
const MAX_CODE_ATTEMPTS = 5;
const MAX_CODES_PER_HOUR = 3;
const NOT_OWNED = "Appointment not found among this customer's upcoming appointments; use an id from find_my_appointments";

/**
 * Upcoming appointments this chat may manage: those the AI booked in this conversation, and those of a customer whose
 * email address was verified in this conversation (verify_customer) during the last 24 hours.
 */
function ownedAppointments(db: Queryable, tenantId: string, conversationId: string, appointmentId?: string, forUpdate = false) {
  return db.query(
    `select a.id,a.service_id,a.staff_id,a.starts_at,a.ends_at,a.status,a.customer_id,s.name service_name,s.buffer_min
       from appointments a left join services s on s.id=a.service_id and s.tenant_id=a.tenant_id
      where a.tenant_id=$1 and a.status in ('requested','confirmed') and a.starts_at>now() and ($3::uuid is null or a.id=$3)
        and (exists (select 1 from appointment_events e where e.tenant_id=$1 and e.appointment_id=a.id and e.actor='ai'
                      and e.event_type='created' and e.metadata->>'conversationId'=$2::text)
             or a.customer_id in (select v.customer_id from chat_identity_verifications v where v.tenant_id=$1 and v.conversation_id=$2::uuid
                                    and v.verified_at>now()-make_interval(hours=>$4)))
      order by a.starts_at limit 20${forUpdate ? ' for update of a' : ''}`,
    [tenantId, conversationId, appointmentId ?? null, VERIFICATION_VALID_HOURS],
  );
}

function codeHash(conversationId: string, code: string) {
  return createHash('sha256').update(`${conversationId}:${code}`).digest('hex');
}

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>();

  register(tool: ToolDefinition) {
    this.tools.set(tool.name, tool);
  }

  /** Specs of the tools the employee may use, in the order configured. */
  specs(allowed: string[]): ToolSpec[] {
    return allowed
      .map((name) => this.tools.get(name))
      .filter((tool): tool is ToolDefinition => Boolean(tool))
      .map(({ name, description, parameters }) => ({ name, description, parameters }));
  }

  async execute(name: string, input: unknown, allowed: string[], context: ToolContext) {
    if (!allowed.includes(name)) throw new ToolInputError(`Tool ${name} is not allowed for this AI employee`);
    const tool = this.tools.get(name);
    if (!tool) throw new ToolInputError(`Unknown tool ${name}`);
    const args = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
    return tool.execute(args, context);
  }
}

function str(input: Record<string, unknown>, key: string, max: number, required = true): string | undefined {
  const value = input[key];
  if (value === undefined || value === null || value === '') {
    if (required) throw new ToolInputError(`${key} is required`);
    return undefined;
  }
  if (typeof value !== 'string' || value.trim().length > max)
    throw new ToolInputError(`${key} must be a string of at most ${max} characters`);
  return value.trim();
}

function uuid(input: Record<string, unknown>, key: string, required = true): string | undefined {
  const value = str(input, key, 64, required);
  if (value !== undefined && !isUuid(value)) throw new ToolInputError(`${key} must be an id returned by get_business_info`);
  return value;
}

function day(input: Record<string, unknown>): string {
  try {
    return reqDay(input.date, 'date');
  } catch {
    throw new ToolInputError('date must be a valid YYYY-MM-DD date');
  }
}

function money(minor: number | null, currency: string | null) {
  if (minor === null || minor === undefined) return null;
  return `${String(currency ?? '').trim()} ${(Number(minor) / 100).toFixed(2)}`.trim();
}

/** Tools available to AI employees. Every query is scoped to the tenant of the conversation. */
export function createToolRegistry({ db, knowledge, appointments, mail, rateLimits }: ToolDependencies): ToolRegistry {
  const registry = new ToolRegistry();

  const serviceById = async (tenantId: string, serviceId: string) => {
    const result = await db.query(
      'select id,name,duration_min,buffer_min from services where tenant_id=$1 and id=$2 and active and deleted_at is null',
      [tenantId, serviceId],
    );
    if (!result.rowCount) throw new ToolInputError('Service not found; use a serviceId from get_business_info');
    return result.rows[0];
  };

  const freeSlots = async (tenantId: string, serviceId: string, date: string, staffId?: string) => {
    try {
      return await appointments.availability(tenantId, serviceId, date, staffId);
    } catch (error) {
      if (error instanceof NotFoundException) throw new ToolInputError(`${error.message}; use ids from get_business_info`);
      throw error;
    }
  };

  registry.register({
    name: 'get_business_info',
    description:
      "Business name, address, time zone, today's local date, weekly opening hours, bookable services (with ids, prices and durations) and upcoming holidays.",
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    execute: async (_input, { tenantId }) => {
      const tenant = (await db.query('select name from tenants where id=$1', [tenantId])).rows[0];
      const locations = (
        await db.query('select name,address,timezone from business_locations where tenant_id=$1 order by created_at', [tenantId])
      ).rows;
      const timezone = await appointments.timezone(tenantId);
      const today = localDate(new Date(), timezone);
      const hours = (
        await db.query('select weekday,is_closed,open_time,close_time from business_hours where tenant_id=$1 order by weekday', [tenantId])
      ).rows.map((h) => ({
        weekday: Number(h.weekday),
        closed: Boolean(h.is_closed) || !h.open_time || !h.close_time,
        open: h.open_time ? String(h.open_time).slice(0, 5) : null,
        close: h.close_time ? String(h.close_time).slice(0, 5) : null,
      }));
      const services = (
        await db.query(
          'select id,name,description,price_minor,currency,duration_min from services where tenant_id=$1 and active and deleted_at is null order by name limit 100',
          [tenantId],
        )
      ).rows.map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description ?? null,
        price: money(s.price_minor, s.currency),
        durationMin: Number(s.duration_min),
      }));
      const holidays = (
        await db.query(
          "select to_char(holiday_date,'YYYY-MM-DD') date,name from holidays where tenant_id=$1 and holiday_date>=$2::date and holiday_date<$2::date+60 order by holiday_date",
          [tenantId, today],
        )
      ).rows;
      return {
        name: tenant?.name ?? null,
        timezone,
        today,
        weekdays: '0=Sunday ... 6=Saturday',
        locations,
        hours,
        services,
        upcomingHolidays: holidays,
      };
    },
  });

  registry.register({
    name: 'search_knowledge',
    description: "Search the business's approved knowledge base (policies, FAQs, prices). Returns matching excerpts with their source.",
    parameters: {
      type: 'object',
      properties: { query: { type: 'string', description: 'What to look up' } },
      required: ['query'],
      additionalProperties: false,
    },
    execute: async (input, { tenantId }) => {
      const query = str(input, 'query', 500)!;
      const results = await knowledge.search(tenantId, query);
      return { results: results.slice(0, 5).map((r: any) => ({ source: r.citation, content: String(r.content).slice(0, 1200) })) };
    },
  });

  registry.register({
    name: 'check_availability',
    description: 'Free appointment start times for a service on a local date (business time zone). Optionally for one staff member.',
    parameters: {
      type: 'object',
      properties: {
        serviceId: { type: 'string', description: 'Service id from get_business_info' },
        date: { type: 'string', description: 'Local date, YYYY-MM-DD' },
        staffId: { type: 'string', description: 'Optional staff member id' },
      },
      required: ['serviceId', 'date'],
      additionalProperties: false,
    },
    execute: async (input, { tenantId }) => {
      const serviceId = uuid(input, 'serviceId')!;
      const date = day(input);
      const staffId = uuid(input, 'staffId', false);
      const service = await serviceById(tenantId, serviceId);
      const slots = await freeSlots(tenantId, serviceId, date, staffId);
      const timezone = slots[0]?.timezone ?? (await appointments.timezone(tenantId));
      return {
        service: { id: service.id, name: service.name, durationMin: Number(service.duration_min) },
        date,
        timezone,
        slots: slots
          .slice(0, MAX_SLOTS_RETURNED)
          .map((slot) => ({ time: localTime(new Date(slot.startsAt), timezone), startsAt: slot.startsAt, staffId: slot.staffId })),
        more: slots.length > MAX_SLOTS_RETURNED,
      };
    },
  });

  registry.register({
    name: 'book_appointment',
    description:
      "Book an appointment at a free time returned by check_availability. Needs the customer's name and an email or phone number. Only report a booking as made when the result has booked=true.",
    parameters: {
      type: 'object',
      properties: {
        serviceId: { type: 'string' },
        date: { type: 'string', description: 'Local date, YYYY-MM-DD' },
        time: { type: 'string', description: 'Local start time, HH:MM (24 h)' },
        customerName: { type: 'string' },
        email: { type: 'string' },
        phone: { type: 'string' },
        staffId: { type: 'string' },
        notes: { type: 'string' },
      },
      required: ['serviceId', 'date', 'time', 'customerName'],
      additionalProperties: false,
    },
    execute: async (input, context) => {
      const { tenantId } = context;
      const serviceId = uuid(input, 'serviceId')!;
      const date = day(input);
      const time = str(input, 'time', 5)!;
      if (!TIME.test(time)) throw new ToolInputError('time must be HH:MM (24 h)');
      const customerName = str(input, 'customerName', 100)!;
      const email = str(input, 'email', 254, false)?.toLowerCase();
      const phone = str(input, 'phone', 25, false)?.replace(/[\s-]/g, '');
      if (email && !EMAIL.test(email)) throw new ToolInputError('email is not a valid email address');
      if (phone && !PHONE.test(phone)) throw new ToolInputError('phone is not a valid phone number');
      if (!email && !phone) throw new ToolInputError('an email or a phone number is required');
      const staffId = uuid(input, 'staffId', false);
      const notes = str(input, 'notes', 500, false);

      const service = await serviceById(tenantId, serviceId);
      const slots = await freeSlots(tenantId, serviceId, date, staffId);
      const timezone = slots[0]?.timezone ?? (await appointments.timezone(tenantId));
      const alternatives = slots.map((slot) => localTime(new Date(slot.startsAt), timezone)).slice(0, MAX_SLOTS_RETURNED);
      const slot = slots.find((s) => localTime(new Date(s.startsAt), timezone) === time);
      const summary = { service: service.name, date, time, timezone, customerName };
      if (!slot) return { booked: false, reason: 'SLOT_UNAVAILABLE', ...summary, alternatives };
      // The playground never writes: it shows what would be booked.
      if (context.mode === 'test') return { booked: false, dryRun: true, ...summary, startsAt: slot.startsAt };
      if (!context.conversationId) throw new ToolInputError('Bookings can only be made from a conversation');

      const start = new Date(slot.startsAt);
      const end = new Date(slot.endsAt);
      const buffer = Number(service.buffer_min) * 60000;
      try {
        return await db.transaction(async (client) => {
          // Serialise bookings per tenant so the re-check below and the insert cannot interleave with another one.
          await lockTenantBookings(client, tenantId);
          const made = await client.query(
            "select count(*)::int count from appointment_events where tenant_id=$1 and actor='ai' and event_type='created' and metadata->>'conversationId'=$2",
            [tenantId, context.conversationId],
          );
          if (made.rows[0].count >= MAX_AI_BOOKINGS_PER_CONVERSATION) return { booked: false, reason: 'BOOKING_LIMIT', ...summary };
          const clash = await client.query(
            "select 1 from appointments where tenant_id=$1 and status in ('requested','confirmed') and ($2::uuid is null or staff_id=$2) and starts_at<$4 and ends_at>$3 limit 1",
            [tenantId, staffId ?? null, new Date(start.getTime() - buffer).toISOString(), new Date(end.getTime() + buffer).toISOString()],
          );
          if (clash.rowCount)
            return { booked: false, reason: 'SLOT_UNAVAILABLE', ...summary, alternatives: alternatives.filter((a) => a !== time) };

          const existing = await client.query(
            'select id from customers where tenant_id=$1 and (($2::text is not null and email=$2::citext) or ($3::text is not null and phone=$3)) order by created_at limit 1',
            [tenantId, email ?? null, phone ?? null],
          );
          const customerId: string =
            existing.rows[0]?.id ??
            (
              await client.query('insert into customers(tenant_id,name,email,phone) values($1,$2,$3,$4) returning id', [
                tenantId,
                customerName,
                email ?? null,
                phone ?? null,
              ])
            ).rows[0].id;
          const appointment = await appointments.create(
            tenantId,
            { customerId, serviceId, staffId, startsAt: slot.startsAt, endsAt: slot.endsAt, notes },
            client,
            { actor: 'ai', metadata: { conversationId: context.conversationId, employeeId: context.employeeId } },
          );
          await client.query(
            'update conversations set customer_id=coalesce(customer_id,$3),updated_at=now() where tenant_id=$1 and id=$2',
            [tenantId, context.conversationId, customerId],
          );
          return { booked: true, appointmentId: appointment.id, status: appointment.status, ...summary, startsAt: appointment.starts_at };
        });
      } catch (error) {
        if (error instanceof HttpException && (error.getResponse() as any)?.code === 'SLOT_UNAVAILABLE') {
          return { booked: false, reason: 'SLOT_UNAVAILABLE', ...summary, alternatives: alternatives.filter((a) => a !== time) };
        }
        throw error;
      }
    },
  });

  /** The conversation of a public chat; customer self-service is not available in the playground. */
  const chatOnly = (context: ToolContext): string => {
    if (!['public_chat', 'approved_action'].includes(context.mode) || !context.conversationId)
      throw new ToolInputError('Managing appointments is only available to customers in a chat (not in test mode)');
    return context.conversationId;
  };

  const describe = (row: any, timezone: string) => ({
    appointmentId: row.id,
    serviceId: row.service_id,
    service: row.service_name ?? 'Appointment',
    date: localDate(new Date(row.starts_at), timezone),
    time: localTime(new Date(row.starts_at), timezone),
    status: row.status,
  });

  /**
   * Two-step confirmation. The first call records the proposal and asks for confirmation; `confirm=true` carries it out
   * only if the same proposal was made before the customer's latest message, i.e. the customer saw it and answered.
   */
  const confirmed = async (
    client: PoolClient,
    tenantId: string,
    conversationId: string,
    appointmentId: string,
    action: 'cancel' | 'reschedule',
    payload: Record<string, unknown>,
    confirm: boolean,
  ): Promise<boolean> => {
    if (confirm) {
      const pending = await client.query(
        `select id from ai_pending_actions
          where tenant_id=$1 and conversation_id=$2 and appointment_id=$3 and action=$4 and payload=$5::jsonb
            and consumed_at is null and expires_at>now()
            and created_at<(select max(created_at) from messages where tenant_id=$1 and conversation_id=$2 and role='customer')
          order by created_at desc limit 1 for update`,
        [tenantId, conversationId, appointmentId, action, JSON.stringify(payload)],
      );
      if (pending.rowCount) {
        await client.query('update ai_pending_actions set consumed_at=now() where id=$1', [pending.rows[0].id]);
        return true;
      }
    }
    await client.query(
      'delete from ai_pending_actions where tenant_id=$1 and conversation_id=$2 and appointment_id=$3 and action=$4 and consumed_at is null',
      [tenantId, conversationId, appointmentId, action],
    );
    await client.query(
      'insert into ai_pending_actions(tenant_id,conversation_id,appointment_id,action,payload,expires_at) values($1,$2,$3,$4,$5,now()+make_interval(mins=>$6))',
      [tenantId, conversationId, appointmentId, action, JSON.stringify(payload), CONFIRMATION_TTL_MINUTES],
    );
    return false;
  };

  registry.register({
    name: 'find_my_appointments',
    description:
      "The customer's upcoming appointments that this chat may manage: those booked in this chat, plus all of the customer's appointments once verify_customer has succeeded.",
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    execute: async (_input, context) => {
      const conversationId = chatOnly(context);
      const timezone = await appointments.timezone(context.tenantId);
      const rows = (await ownedAppointments(db, context.tenantId, conversationId)).rows;
      const verified = (
        await db.query(
          'select 1 from chat_identity_verifications where tenant_id=$1 and conversation_id=$2 and verified_at>now()-make_interval(hours=>$3) limit 1',
          [context.tenantId, conversationId, VERIFICATION_VALID_HOURS],
        )
      ).rowCount;
      return {
        verified: Boolean(verified),
        timezone,
        appointments: rows.map((row) => describe(row, timezone)),
        ...(verified
          ? {}
          : { note: 'Only appointments booked in this chat are listed. For others, verify the customer with verify_customer.' }),
      };
    },
  });

  registry.register({
    name: 'verify_customer',
    description:
      "Verify the customer's identity by email before showing or changing appointments not booked in this chat. Call with { email } to send a 6-digit code to that address, then with { email, code } once the customer gives you the code.",
    parameters: {
      type: 'object',
      properties: { email: { type: 'string' }, code: { type: 'string', description: 'The 6-digit code from the email' } },
      required: ['email'],
      additionalProperties: false,
    },
    execute: async (input, context) => {
      const conversationId = chatOnly(context);
      const { tenantId } = context;
      const email = str(input, 'email', 254)!.toLowerCase();
      if (!EMAIL.test(email)) throw new ToolInputError('email is not a valid email address');
      const code = str(input, 'code', 10, false);

      if (code === undefined) {
        const limit = await rateLimits.hit(`ai.verify.send:${conversationId}`, MAX_CODES_PER_HOUR, 3600);
        if (!limit.allowed) return { sent: false, reason: 'TOO_MANY_CODES', retryAfterSeconds: limit.retryAfterSeconds };
        await db.transaction(async (client) => {
          const customer = (
            await client.query('select id,email from customers where tenant_id=$1 and email=$2::citext order by created_at limit 1', [
              tenantId,
              email,
            ])
          ).rows[0];
          if (!customer) return;
          const secret = String(randomInt(0, 1_000_000)).padStart(6, '0');
          await client.query(
            'insert into chat_identity_verifications(tenant_id,conversation_id,customer_id,code_hash,expires_at) values($1,$2,$3,$4,now()+make_interval(mins=>$5))',
            [tenantId, conversationId, customer.id, codeHash(conversationId, secret), CODE_TTL_MINUTES],
          );
          const business = (await client.query('select name from tenants where id=$1', [tenantId])).rows[0];
          await mail.enqueue(client, tenantId, String(customer.email), {
            kind: 'customer_code',
            code: secret,
            businessName: business?.name ?? 'us',
          });
        });
        // The same answer whether or not the address belongs to a customer, so the chat cannot be used to probe emails.
        return {
          sent: true,
          message: 'If this email belongs to a customer, a 6-digit code has been sent to it. Ask the customer for the code.',
        };
      }

      if (!/^\d{6}$/.test(code)) return { verified: false, reason: 'WRONG_CODE' };
      return db.transaction(async (client) => {
        const pending = (
          await client.query(
            `select v.id,v.code_hash,v.attempts,v.customer_id from chat_identity_verifications v
               join customers c on c.id=v.customer_id and c.tenant_id=v.tenant_id
              where v.tenant_id=$1 and v.conversation_id=$2 and c.email=$3::citext and v.verified_at is null and v.expires_at>now()
              order by v.created_at desc limit 1 for update of v`,
            [tenantId, conversationId, email],
          )
        ).rows[0];
        if (!pending) return { verified: false, reason: 'NO_ACTIVE_CODE' };
        if (pending.attempts >= MAX_CODE_ATTEMPTS) return { verified: false, reason: 'TOO_MANY_ATTEMPTS' };
        const expected = Buffer.from(pending.code_hash, 'hex');
        const actual = Buffer.from(codeHash(conversationId, code), 'hex');
        if (!timingSafeEqual(expected, actual)) {
          await client.query('update chat_identity_verifications set attempts=attempts+1 where id=$1', [pending.id]);
          return { verified: false, reason: 'WRONG_CODE', attemptsLeft: MAX_CODE_ATTEMPTS - pending.attempts - 1 };
        }
        await client.query('update chat_identity_verifications set verified_at=now() where id=$1', [pending.id]);
        await client.query('update conversations set customer_id=coalesce(customer_id,$3),updated_at=now() where tenant_id=$1 and id=$2', [
          tenantId,
          conversationId,
          pending.customer_id,
        ]);
        return { verified: true };
      });
    },
  });

  registry.register({
    name: 'cancel_appointment',
    description:
      "Cancel one of the customer's appointments (id from find_my_appointments). First call without confirm: it returns the details to show the customer. After the customer confirms in their next message, call again with confirm=true.",
    parameters: {
      type: 'object',
      properties: { appointmentId: { type: 'string' }, confirm: { type: 'boolean' } },
      required: ['appointmentId'],
      additionalProperties: false,
    },
    execute: async (input, context) => {
      const conversationId = chatOnly(context);
      const { tenantId } = context;
      const appointmentId = str(input, 'appointmentId', 64)!;
      if (!isUuid(appointmentId)) throw new ToolInputError(NOT_OWNED);
      const timezone = await appointments.timezone(tenantId);
      return db.transaction(async (client) => {
        await lockTenantBookings(client, tenantId);
        const row = (await ownedAppointments(client, tenantId, conversationId, appointmentId, true)).rows[0];
        if (!row) throw new ToolInputError(NOT_OWNED);
        const summary = describe(row, timezone);
        if (!(await confirmed(client, tenantId, conversationId, appointmentId, 'cancel', {}, input.confirm === true))) {
          return {
            cancelled: false,
            needsConfirmation: true,
            ...summary,
            message: 'Ask the customer to confirm the cancellation, then call again with confirm=true.',
          };
        }
        await appointments.status(tenantId, appointmentId, 'cancelled', client, { actor: 'ai', metadata: { conversationId } });
        return { cancelled: true, ...summary, status: 'cancelled' };
      });
    },
  });

  registry.register({
    name: 'reschedule_appointment',
    description:
      "Move one of the customer's appointments (id from find_my_appointments) to a free time from check_availability. First call without confirm: it returns the change to show the customer. After the customer confirms in their next message, call again with the same date, time and confirm=true.",
    parameters: {
      type: 'object',
      properties: {
        appointmentId: { type: 'string' },
        date: { type: 'string', description: 'New local date, YYYY-MM-DD' },
        time: { type: 'string', description: 'New local start time, HH:MM (24 h)' },
        confirm: { type: 'boolean' },
      },
      required: ['appointmentId', 'date', 'time'],
      additionalProperties: false,
    },
    execute: async (input, context) => {
      const conversationId = chatOnly(context);
      const { tenantId } = context;
      const appointmentId = str(input, 'appointmentId', 64)!;
      if (!isUuid(appointmentId)) throw new ToolInputError(NOT_OWNED);
      const date = day(input);
      const time = str(input, 'time', 5)!;
      if (!TIME.test(time)) throw new ToolInputError('time must be HH:MM (24 h)');
      const current = (await ownedAppointments(db, tenantId, conversationId, appointmentId)).rows[0];
      if (!current) throw new ToolInputError(NOT_OWNED);
      if (!current.service_id) throw new ToolInputError('This appointment has no service; a team member must reschedule it');
      const timezone = await appointments.timezone(tenantId);
      const slots = await freeSlots(tenantId, current.service_id, date);
      const alternatives = slots.map((slot) => localTime(new Date(slot.startsAt), timezone)).slice(0, MAX_SLOTS_RETURNED);
      const slot = slots.find((s) => localTime(new Date(s.startsAt), timezone) === time);
      const change = { from: describe(current, timezone), to: { date, time, timezone } };
      if (!slot) return { rescheduled: false, reason: 'SLOT_UNAVAILABLE', ...change, alternatives };

      return db.transaction(async (client) => {
        await lockTenantBookings(client, tenantId);
        const row = (await ownedAppointments(client, tenantId, conversationId, appointmentId, true)).rows[0];
        if (!row) throw new ToolInputError(NOT_OWNED);
        const start = new Date(slot.startsAt);
        const end = new Date(slot.endsAt);
        const buffer = Number(row.buffer_min ?? 0) * 60000;
        const clash = await client.query(
          "select 1 from appointments where tenant_id=$1 and id<>$2 and status in ('requested','confirmed') and ($3::uuid is null or staff_id=$3) and starts_at<$5 and ends_at>$4 limit 1",
          [
            tenantId,
            appointmentId,
            row.staff_id,
            new Date(start.getTime() - buffer).toISOString(),
            new Date(end.getTime() + buffer).toISOString(),
          ],
        );
        if (clash.rowCount)
          return { rescheduled: false, reason: 'SLOT_UNAVAILABLE', ...change, alternatives: alternatives.filter((a) => a !== time) };
        if (!(await confirmed(client, tenantId, conversationId, appointmentId, 'reschedule', { date, time }, input.confirm === true))) {
          return {
            rescheduled: false,
            needsConfirmation: true,
            ...change,
            message: 'Ask the customer to confirm the change, then call again with the same date, time and confirm=true.',
          };
        }
        await appointments.reschedule(tenantId, appointmentId, { startsAt: slot.startsAt, endsAt: slot.endsAt }, client, {
          actor: 'ai',
          metadata: { conversationId },
        });
        return { rescheduled: true, ...change };
      });
    },
  });

  registry.register({
    name: 'handover_to_human',
    description:
      'Hand the conversation to a human team member (customer asks for a person, is upset, or the request is outside what you can do).',
    parameters: { type: 'object', properties: { reason: { type: 'string' } }, additionalProperties: false },
    execute: async (input, context) => ({
      handover: true,
      conversationId: context.conversationId ?? null,
      reason: str(input, 'reason', 200, false) ?? null,
    }),
  });

  for (const name of AI_TOOL_NAMES) if (!registry.specs([name]).length) throw new Error(`Tool ${name} is not implemented`);
  return registry;
}
