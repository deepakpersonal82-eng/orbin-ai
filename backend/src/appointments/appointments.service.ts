import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../database/client';
import { isUuid, optBool, optInt, optQueryDate, optString, optUuid, reqDate, reqDay } from '../common/validation';
import { isValidTimeZone, pgTimeToMinutes, zonedTimeToUtc } from '../common/time';

import { APPOINTMENT_CREATE_STATUSES, APPOINTMENT_STATUSES, APPOINTMENT_TRANSITIONS as TRANSITIONS } from '../meta/options';

/** Who changed an appointment, recorded on its events: staff (the tenant API) or the AI receptionist. */
export type AppointmentOrigin = { actor: 'staff' | 'ai'; metadata?: Record<string, unknown> };
const STAFF: AppointmentOrigin = { actor: 'staff' };

/**
 * Serialises the bookings of one tenant (staff API and AI) for the rest of the transaction, so that an availability
 * re-check and the write that follows it cannot interleave with another booking.
 */
export async function lockTenantBookings(client: PoolClient, tenantId: string) {
  await client.query('select pg_advisory_xact_lock(hashtext($1))', [`bookings:${tenantId}`]);
}

@Injectable()
export class AppointmentsService {
  constructor(private readonly db: DatabaseService) {}

  async settings(t: string) {
    return (
      (
        await this.db.query(
          'select tenant_id,enabled,slot_step_min,advance_booking_days,confirm_mode from appointment_settings where tenant_id=$1',
          [t],
        )
      ).rows[0] ?? { tenant_id: t, enabled: true, slot_step_min: 30, advance_booking_days: 30, confirm_mode: 'auto' }
    );
  }

  async updateSettings(t: string, body: any) {
    const enabled = optBool(body, 'enabled');
    const slotStepMin = optInt(body, 'slotStepMin', 5, 1440);
    const advanceBookingDays = optInt(body, 'advanceBookingDays', 1, 730);
    const confirmMode = body?.confirmMode === undefined ? undefined : optString(body, 'confirmMode', 20);
    if (confirmMode !== undefined && !['auto', 'manual'].includes(confirmMode ?? ''))
      throw new BadRequestException('confirmMode must be auto or manual');
    return (
      await this.db.query(
        `insert into appointment_settings(tenant_id,enabled,slot_step_min,advance_booking_days,confirm_mode)
         values($1,coalesce($2,true),coalesce($3,30),coalesce($4,30),coalesce($5,'auto'))
         on conflict(tenant_id) do update set enabled=coalesce($2,appointment_settings.enabled),
           slot_step_min=coalesce($3,appointment_settings.slot_step_min),
           advance_booking_days=coalesce($4,appointment_settings.advance_booking_days),
           confirm_mode=coalesce($5,appointment_settings.confirm_mode)
         returning tenant_id,enabled,slot_step_min,advance_booking_days,confirm_mode`,
        [t, enabled ?? null, slotStepMin ?? null, advanceBookingDays ?? null, confirmMode ?? null],
      )
    ).rows[0];
  }

  async list(t: string, from?: string, to?: string) {
    return (
      await this.db.query(
        'select * from appointments where tenant_id=$1 and ($2::timestamptz is null or starts_at >= $2) and ($3::timestamptz is null or starts_at < $3) order by starts_at limit 1000',
        [t, optQueryDate(from, 'from'), optQueryDate(to, 'to')],
      )
    ).rows;
  }

  async timezone(t: string): Promise<string> {
    const r = await this.db.query('select timezone from business_locations where tenant_id=$1 order by created_at limit 1', [t]);
    const tz = r.rows[0]?.timezone;
    return tz && isValidTimeZone(tz) ? tz : 'UTC';
  }

  /** Free slots for a service on a local calendar date, honouring time zone, hours, holidays, staff schedule, time off, buffers and existing bookings. */
  async availability(t: string, serviceId: string, date: string, staffId?: string, excludeAppointmentId?: string) {
    if (!isUuid(serviceId)) throw new BadRequestException('serviceId must be a UUID');
    const day = reqDay(date, 'date');
    if (staffId !== undefined && staffId !== '' && !isUuid(staffId)) throw new BadRequestException('staffId must be a UUID');
    const staff = staffId || undefined;
    // Rescheduling: the appointment being moved must not block its own slots.
    if (excludeAppointmentId !== undefined && excludeAppointmentId !== '' && !isUuid(excludeAppointmentId))
      throw new BadRequestException('excludeAppointmentId must be a UUID');
    const exclude = excludeAppointmentId || null;

    const service = await this.db.query(
      'select duration_min,buffer_min from services where tenant_id=$1 and id=$2 and active and deleted_at is null',
      [t, serviceId],
    );
    if (!service.rowCount) throw new NotFoundException('Service not found');
    const duration = Number(service.rows[0].duration_min);
    const buffer = Number(service.rows[0].buffer_min);
    const settings = (
      await this.db.query('select enabled,slot_step_min,advance_booking_days from appointment_settings where tenant_id=$1', [t])
    ).rows[0] ?? { enabled: true, slot_step_min: 30, advance_booking_days: 30 };
    if (!settings.enabled) return [];
    if ((await this.db.query('select 1 from holidays where tenant_id=$1 and holiday_date=$2', [t, day])).rowCount) return [];

    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    const hours = (
      await this.db.query('select open_time,close_time,is_closed from business_hours where tenant_id=$1 and weekday=$2', [t, weekday])
    ).rows[0];
    if (!hours || hours.is_closed || !hours.open_time || !hours.close_time) return [];
    let windowStart = pgTimeToMinutes(hours.open_time);
    let windowEnd = pgTimeToMinutes(hours.close_time);

    if (staff) {
      const exists = await this.db.query('select 1 from staff_profiles where tenant_id=$1 and id=$2 and active', [t, staff]);
      if (!exists.rowCount) throw new NotFoundException('Staff member not found');
      const schedule = (await this.db.query('select weekday,start_time,end_time from staff_availability where staff_id=$1', [staff])).rows;
      // A staff member with no weekly schedule follows business hours; otherwise they work only their listed days.
      if (schedule.length) {
        const today = schedule.find((s) => Number(s.weekday) === weekday);
        if (!today) return [];
        windowStart = Math.max(windowStart, pgTimeToMinutes(today.start_time));
        windowEnd = Math.min(windowEnd, pgTimeToMinutes(today.end_time));
      }
    }

    const tz = await this.timezone(t);
    const dayStart = zonedTimeToUtc(day, 0, tz);
    const dayEnd = zonedTimeToUtc(day, 24 * 60, tz);
    const bookings = (
      await this.db.query(
        "select starts_at,ends_at from appointments where tenant_id=$1 and status in ('requested','confirmed') and starts_at < $3 and ends_at > $2 and ($4::uuid is null or staff_id=$4) and ($5::uuid is null or id<>$5)",
        [
          t,
          new Date(dayStart.getTime() - buffer * 60000).toISOString(),
          new Date(dayEnd.getTime() + buffer * 60000).toISOString(),
          staff ?? null,
          exclude,
        ],
      )
    ).rows.map((b) => [new Date(b.starts_at).getTime(), new Date(b.ends_at).getTime()]);
    const timeOff = staff
      ? (
          await this.db.query(
            'select starts_at,ends_at from staff_time_off where tenant_id=$1 and staff_id=$2 and starts_at<$3 and ends_at>$4',
            [t, staff, dayEnd.toISOString(), dayStart.toISOString()],
          )
        ).rows.map((x) => [new Date(x.starts_at).getTime(), new Date(x.ends_at).getTime()])
      : [];

    const step = Math.max(5, Number(settings.slot_step_min) || 30);
    const now = Date.now();
    const horizon = now + Number(settings.advance_booking_days ?? 30) * 86400000;
    const slots: Array<{ startsAt: string; endsAt: string; staffId: string | null; timezone: string }> = [];
    for (let minute = windowStart; minute + duration <= windowEnd; minute += step) {
      const start = zonedTimeToUtc(day, minute, tz).getTime();
      const end = start + duration * 60000;
      if (start < now || start > horizon) continue;
      // The buffer keeps a gap after this booking and after neighbouring ones.
      const blocked = [...bookings, ...timeOff].some(([s, e]) => start < e + buffer * 60000 && end + buffer * 60000 > s);
      if (!blocked)
        slots.push({ startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(), staffId: staff ?? null, timezone: tz });
    }
    return slots;
  }

  private async assertReferences(client: PoolClient, t: string, refs: { customerId?: string; serviceId?: string; staffId?: string }) {
    // Foreign keys do not apply RLS, so cross-tenant ids must be rejected explicitly.
    if (refs.customerId && !(await client.query('select 1 from customers where tenant_id=$1 and id=$2', [t, refs.customerId])).rowCount)
      throw new NotFoundException('Customer not found');
    if (
      refs.staffId &&
      !(await client.query('select 1 from staff_profiles where tenant_id=$1 and id=$2 and active', [t, refs.staffId])).rowCount
    )
      throw new NotFoundException('Staff member not found');
    if (refs.serviceId) {
      const s = await client.query('select duration_min from services where tenant_id=$1 and id=$2 and active and deleted_at is null', [
        t,
        refs.serviceId,
      ]);
      if (!s.rowCount) throw new NotFoundException('Service not found');
      return Number(s.rows[0].duration_min);
    }
    return undefined;
  }

  private async assertStaffFree(client: PoolClient, t: string, staffId: string | undefined, start: Date, end: Date) {
    if (!staffId) return;
    const off = await client.query(
      'select 1 from staff_time_off where tenant_id=$1 and staff_id=$2 and starts_at<$4 and ends_at>$3 limit 1',
      [t, staffId, start.toISOString(), end.toISOString()],
    );
    if (off.rowCount) throw new ConflictException({ code: 'STAFF_UNAVAILABLE', message: 'Staff member is on time off' });
  }

  /**
   * Bookings without a staff member are not covered by the appointments_no_staff_overlap exclusion constraint, so two
   * of them could take the same time. Callers hold lockTenantBookings, so this check cannot race another booking.
   */
  private async assertUnstaffedSlotFree(client: PoolClient, t: string, start: Date, end: Date, excludeId?: string) {
    const clash = await client.query(
      "select 1 from appointments where tenant_id=$1 and staff_id is null and status in ('requested','confirmed') and starts_at<$3 and ends_at>$2 and ($4::uuid is null or id<>$4) limit 1",
      [t, start.toISOString(), end.toISOString(), excludeId ?? null],
    );
    if (clash.rowCount) throw new ConflictException({ code: 'SLOT_UNAVAILABLE', message: 'The requested slot is unavailable' });
  }

  /**
   * `client`: run inside the caller's transaction (IdempotencyService, AI booking) so everything commits together.
   * `origin`: who made the booking, recorded on the `created` event (staff by default; `ai` for the AI receptionist).
   */
  async create(t: string, b: any, client?: PoolClient, origin: AppointmentOrigin = STAFF) {
    const customerId = optUuid(b, 'customerId');
    const serviceId = optUuid(b, 'serviceId');
    const staffId = optUuid(b, 'staffId');
    const start = reqDate(b, 'startsAt');
    const requestedStatus = optString(b, 'status', 20);
    if (requestedStatus && !APPOINTMENT_CREATE_STATUSES.includes(requestedStatus))
      throw new BadRequestException('status must be requested or confirmed');
    if (start.getTime() < Date.now() - 60000) throw new BadRequestException('startsAt must be in the future');
    const inTransaction = <R>(work: (c: PoolClient) => Promise<R>) => (client ? work(client) : this.db.transaction(work));
    try {
      return await inTransaction(async (client) => {
        await lockTenantBookings(client, t);
        const duration = await this.assertReferences(client, t, { customerId, serviceId, staffId });
        const end = b?.endsAt !== undefined ? reqDate(b, 'endsAt') : duration ? new Date(start.getTime() + duration * 60000) : undefined;
        if (!end || end <= start) throw new BadRequestException('endsAt must be after startsAt (or provide a serviceId to derive it)');
        await this.assertStaffFree(client, t, staffId, start, end);
        if (!staffId) await this.assertUnstaffedSlotFree(client, t, start, end);
        const settings = (await client.query('select confirm_mode from appointment_settings where tenant_id=$1', [t])).rows[0];
        const status = requestedStatus ?? (settings?.confirm_mode === 'manual' ? 'requested' : 'confirmed');
        const r = (
          await client.query(
            'insert into appointments(tenant_id,customer_id,service_id,staff_id,starts_at,ends_at,status,notes) values($1,$2,$3,$4,$5,$6,$7,$8) returning *',
            [
              t,
              customerId ?? null,
              serviceId ?? null,
              staffId ?? null,
              start.toISOString(),
              end.toISOString(),
              status,
              optString(b, 'notes', 2000) ?? null,
            ],
          )
        ).rows[0];
        await client.query(
          "insert into appointment_events(tenant_id,appointment_id,actor,event_type,metadata) values($1,$2,$3,'created',$4)",
          [t, r.id, origin.actor, JSON.stringify(origin.metadata ?? {})],
        );
        return r;
      });
    } catch (e: any) {
      if (e?.code === '23P01') throw new ConflictException({ code: 'SLOT_UNAVAILABLE', message: 'The requested slot is unavailable' });
      throw e;
    }
  }

  /** `client` and `origin` as for `create`. */
  async status(t: string, id: string, status: string, client?: PoolClient, origin: AppointmentOrigin = STAFF) {
    if (!APPOINTMENT_STATUSES.includes(status)) throw new BadRequestException('Invalid appointment status');
    const inTransaction = <R>(work: (c: PoolClient) => Promise<R>) => (client ? work(client) : this.db.transaction(work));
    return inTransaction(async (client) => {
      const current = await client.query('select status from appointments where tenant_id=$1 and id=$2 for update', [t, id]);
      if (!current.rowCount) throw new NotFoundException('Appointment not found');
      const from = current.rows[0].status;
      if (!(TRANSITIONS[from] ?? []).includes(status))
        throw new ConflictException({ code: 'INVALID_STATUS_TRANSITION', message: `Cannot change appointment from ${from} to ${status}` });
      const r = (await client.query('update appointments set status=$1 where tenant_id=$2 and id=$3 returning *', [status, t, id])).rows[0];
      await client.query('insert into appointment_events(tenant_id,appointment_id,actor,event_type,metadata) values($1,$2,$3,$4,$5)', [
        t,
        id,
        origin.actor,
        status,
        JSON.stringify({ from, ...origin.metadata }),
      ]);
      if (['cancelled', 'expired', 'no_show', 'completed'].includes(status)) {
        await client.query(
          "update appointment_reminders set status='cancelled' where tenant_id=$1 and appointment_id=$2 and status in ('scheduled','queued')",
          [t, id],
        );
      }
      return r;
    });
  }

  /** `client` and `origin` as for `create`. */
  async reschedule(t: string, id: string, b: any, client?: PoolClient, origin: AppointmentOrigin = STAFF) {
    const start = reqDate(b, 'startsAt');
    const end = reqDate(b, 'endsAt');
    if (end <= start) throw new BadRequestException('endsAt must be after startsAt');
    if (start.getTime() < Date.now() - 60000) throw new BadRequestException('startsAt must be in the future');
    const staffId = optUuid(b, 'staffId');
    const inTransaction = <R>(work: (c: PoolClient) => Promise<R>) => (client ? work(client) : this.db.transaction(work));
    try {
      return await inTransaction(async (client) => {
        await lockTenantBookings(client, t);
        const current = await client.query(
          "select * from appointments where tenant_id=$1 and id=$2 and status in ('requested','confirmed') for update",
          [t, id],
        );
        if (!current.rowCount) throw new NotFoundException('Appointment not found or not reschedulable');
        await this.assertReferences(client, t, { staffId });
        const effectiveStaff = staffId ?? current.rows[0].staff_id ?? undefined;
        await this.assertStaffFree(client, t, effectiveStaff, start, end);
        if (!effectiveStaff) await this.assertUnstaffedSlotFree(client, t, start, end, id);
        const result = await client.query(
          'update appointments set starts_at=$1,ends_at=$2,staff_id=coalesce($3,staff_id) where tenant_id=$4 and id=$5 returning *',
          [start.toISOString(), end.toISOString(), staffId ?? null, t, id],
        );
        // Reminders are scheduled at absolute times: any that would now fire at or after the new start are void.
        await client.query(
          "update appointment_reminders set status='cancelled' where tenant_id=$1 and appointment_id=$2 and status in ('scheduled','queued') and remind_at>=$3",
          [t, id, start.toISOString()],
        );
        await client.query(
          "insert into appointment_events(tenant_id,appointment_id,actor,event_type,metadata) values($1,$2,$3,'rescheduled',$4)",
          [
            t,
            id,
            origin.actor,
            JSON.stringify({
              ...origin.metadata,
              from: { startsAt: current.rows[0].starts_at, endsAt: current.rows[0].ends_at, staffId: current.rows[0].staff_id },
              to: { startsAt: start.toISOString(), endsAt: end.toISOString(), staffId: staffId ?? current.rows[0].staff_id },
            }),
          ],
        );
        return result.rows[0];
      });
    } catch (e: any) {
      if (e?.code === '23P01') throw new ConflictException({ code: 'SLOT_UNAVAILABLE', message: 'The requested slot is unavailable' });
      throw e;
    }
  }

  async events(t: string, id: string) {
    const exists = await this.db.query('select 1 from appointments where tenant_id=$1 and id=$2', [t, id]);
    if (!exists.rowCount) throw new NotFoundException('Appointment not found');
    return (await this.db.query('select * from appointment_events where tenant_id=$1 and appointment_id=$2 order by created_at', [t, id]))
      .rows;
  }
}
