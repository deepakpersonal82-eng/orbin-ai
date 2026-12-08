import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions as Perm } from '../auth/permissions.decorator';
import { IdempotencyService } from '../infrastructure/idempotency/idempotency.service';
import { AppointmentsService } from './appointments.service';
import { AppointmentReminderService } from './appointment-reminder.service';

@ApiTags('appointments')
@ApiBearerAuth()
@UseGuards(AuthGuard, PermissionsGuard)
@Controller('appointments')
export class AppointmentsController {
  constructor(
    private readonly s: AppointmentsService,
    private readonly idempotency: IdempotencyService,
    private readonly reminders: AppointmentReminderService,
  ) {}
  private t(r: any) {
    return r.user.tenantId;
  }

  @Get('settings') @Perm('appointments.read.all') settings(@Req() r: any) {
    return this.s.settings(this.t(r));
  }
  @Patch('settings') @Perm('appointments.manage') updateSettings(@Req() r: any, @Body() b: any) {
    return this.s.updateSettings(this.t(r), b ?? {});
  }

  @Get() @Perm('appointments.read.all') list(@Req() r: any, @Query('from') f?: string, @Query('to') to?: string) {
    return this.s.list(this.t(r), f, to);
  }
  @Get('availability') @Perm('appointments.read.all') availability(
    @Req() r: any,
    @Query('serviceId') serviceId: string,
    @Query('date') date: string,
    @Query('staffId') staffId?: string,
    @Query('excludeAppointmentId') excludeAppointmentId?: string,
  ) {
    return this.s.availability(this.t(r), serviceId, date, staffId, excludeAppointmentId);
  }

  @Post()
  @Perm('appointments.manage')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  create(@Req() r: any, @Body() b: any, @Headers('idempotency-key') key?: string) {
    return this.idempotency.run(this.t(r), r.user.sub, 'appointment.create', key, b, (client) => this.s.create(this.t(r), b, client));
  }

  @Get(':id/events') @Perm('appointments.read.all') events(@Req() r: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.s.events(this.t(r), id);
  }
  @Patch(':id/status') @Perm('appointments.manage') status(@Req() r: any, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.s.status(this.t(r), id, String(b?.status ?? ''));
  }
  @Patch(':id/reschedule') @Perm('appointments.manage') reschedule(@Req() r: any, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.s.reschedule(this.t(r), id, b);
  }
  @Post(':id/reminders') @Perm('appointments.manage') scheduleReminder(
    @Req() r: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: any,
  ) {
    return this.reminders.schedule(this.t(r), id, b);
  }
  @Get(':id/reminders') @Perm('appointments.read.all') listReminders(@Req() r: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.reminders.list(this.t(r), id);
  }
}
