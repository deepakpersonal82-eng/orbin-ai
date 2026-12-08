import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/client';
import { reqDate } from '../common/validation';

import { REMINDER_CHANNELS } from '../meta/options';

@Injectable()
export class AppointmentReminderService {
  constructor(private readonly db: DatabaseService) {}

  /** Schedules a reminder; the outbox event becomes available for delivery at `remindAt`. */
  async schedule(tenantId: string, appointmentId: string, body: any) {
    const channel = String(body?.channel ?? 'email');
    if (!REMINDER_CHANNELS.includes(channel)) throw new BadRequestException(`channel must be one of ${REMINDER_CHANNELS.join(', ')}`);
    const remindAt = reqDate(body, 'remindAt');
    if (remindAt.getTime() <= Date.now()) throw new BadRequestException('remindAt must be in the future');
    try {
      return await this.db.transaction(async (client) => {
        const appointment = await client.query('select id,starts_at,status from appointments where tenant_id=$1 and id=$2', [
          tenantId,
          appointmentId,
        ]);
        if (!appointment.rowCount) throw new NotFoundException('Appointment not found');
        if (!['requested', 'confirmed'].includes(appointment.rows[0].status))
          throw new ConflictException('Appointment is not eligible for reminders');
        if (remindAt >= new Date(appointment.rows[0].starts_at))
          throw new BadRequestException('remindAt must be before the appointment starts');
        const reminder = (
          await client.query(
            'insert into appointment_reminders(tenant_id,appointment_id,channel,remind_at) values($1,$2,$3,$4) returning *',
            [tenantId, appointmentId, channel, remindAt.toISOString()],
          )
        ).rows[0];
        await client.query('insert into outbox_events(tenant_id,event_type,payload,available_at) values($1,$2,$3,$4)', [
          tenantId,
          'appointment.reminder.scheduled',
          JSON.stringify({ reminderId: reminder.id, appointmentId, channel, remindAt: reminder.remind_at }),
          remindAt.toISOString(),
        ]);
        return reminder;
      });
    } catch (error: any) {
      if (error?.code === '23505') throw new ConflictException('Reminder already scheduled');
      throw error;
    }
  }

  async list(tenantId: string, appointmentId: string) {
    return (
      await this.db.query('select * from appointment_reminders where tenant_id=$1 and appointment_id=$2 order by remind_at', [
        tenantId,
        appointmentId,
      ])
    ).rows;
  }
}
