import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions as Perm } from '../auth/permissions.decorator';
import { BusinessService } from './business.service';

@ApiTags('business')
@ApiBearerAuth()
@UseGuards(AuthGuard, PermissionsGuard)
@Controller()
export class BusinessController {
  constructor(private readonly service: BusinessService) {}
  private id(req: any) {
    return req.user.tenantId;
  }

  @Get('tenant') @Perm('tenant.read') tenant(@Req() r: any) {
    return this.service.tenant(this.id(r));
  }
  @Patch('tenant') @Perm('tenant.manage') update(@Req() r: any, @Body() b: any) {
    return this.service.updateTenant(this.id(r), b);
  }
  @Get('tenant/onboarding') @Perm('tenant.read') onboarding(@Req() r: any) {
    return this.service.onboarding(this.id(r));
  }

  @Get('tenant/starter-kit') @Perm('tenant.read') starterKit(@Req() r: any) {
    return this.service.starterKit(this.id(r));
  }
  @Post('tenant/starter-kit/apply') @Perm('tenant.manage') applyStarterKit(@Req() r: any, @Body() b: any) {
    return this.service.applyStarterKit(this.id(r), b, r.user.permissions ?? []);
  }

  @Get('services') @Perm('services.read') services(@Req() r: any) {
    return this.service.services(this.id(r));
  }
  @Post('services') @Perm('services.manage') createService(@Req() r: any, @Body() b: any) {
    return this.service.createService(this.id(r), b);
  }
  @Patch('services/:id') @Perm('services.manage') updateService(@Req() r: any, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.service.updateService(this.id(r), id, b);
  }
  @Delete('services/:id') @Perm('services.manage') deleteService(@Req() r: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.deleteService(this.id(r), id);
  }

  @Get('faqs') @Perm('knowledge.read') faqs(@Req() r: any) {
    return this.service.faqs(this.id(r));
  }
  @Post('faqs') @Perm('knowledge.manage') createFaq(@Req() r: any, @Body() b: any) {
    return this.service.createFaq(this.id(r), b);
  }
  @Patch('faqs/:id') @Perm('knowledge.manage') updateFaq(@Req() r: any, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.service.updateFaq(this.id(r), id, b);
  }
  @Delete('faqs/:id') @Perm('knowledge.manage') deleteFaq(@Req() r: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.deleteFaq(this.id(r), id);
  }
  @Get('policies') @Perm('knowledge.read') policies(@Req() r: any) {
    return this.service.policies(this.id(r));
  }
  @Patch('policies/:type') @Perm('knowledge.manage') policy(@Req() r: any, @Param('type') type: string, @Body() b: any) {
    return this.service.upsertPolicy(this.id(r), type, b);
  }

  @Get('hours') @Perm('tenant.read') hours(@Req() r: any) {
    return this.service.hours(this.id(r));
  }
  @Put('hours') @Perm('tenant.manage') saveHours(@Req() r: any, @Body() b: any) {
    return this.service.saveHours(this.id(r), Array.isArray(b) ? b : b?.hours);
  }
  @Get('holidays') @Perm('tenant.read') holidays(@Req() r: any) {
    return this.service.holidays(this.id(r));
  }
  @Post('holidays') @Perm('tenant.manage') addHoliday(@Req() r: any, @Body() b: any) {
    return this.service.addHoliday(this.id(r), b);
  }
  @Patch('holidays/:id') @Perm('tenant.manage') renameHoliday(@Req() r: any, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.service.renameHoliday(this.id(r), id, b);
  }
  @Delete('holidays/:id') @Perm('tenant.manage') deleteHoliday(@Req() r: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.deleteHoliday(this.id(r), id);
  }

  @Get('staff') @Perm('staff.read') staff(@Req() r: any) {
    return this.service.staff(this.id(r));
  }
  @Post('staff') @Perm('staff.manage') createStaff(@Req() r: any, @Body() b: any) {
    return this.service.createStaff(this.id(r), b);
  }
  @Post('staff/invitations') @Perm('staff.invite') invite(@Req() r: any, @Body() b: any) {
    return this.service.inviteStaff(this.id(r), b, r.user);
  }
  @Get('staff/:staffId/availability') @Perm('staff.read') availability(@Req() r: any, @Param('staffId', ParseUUIDPipe) staffId: string) {
    return this.service.availability(this.id(r), staffId);
  }
  @Put('staff/:staffId/availability') @Perm('staff.manage') saveAvailability(
    @Req() r: any,
    @Param('staffId', ParseUUIDPipe) staffId: string,
    @Body() b: any,
  ) {
    return this.service.saveAvailability(this.id(r), staffId, Array.isArray(b) ? b : (b?.hours ?? []));
  }
  @Get('staff/:staffId/time-off') @Perm('staff.read') timeOff(@Req() r: any, @Param('staffId', ParseUUIDPipe) staffId: string) {
    return this.service.timeOff(this.id(r), staffId);
  }
  @Post('staff/:staffId/time-off') @Perm('staff.manage') addTimeOff(
    @Req() r: any,
    @Param('staffId', ParseUUIDPipe) staffId: string,
    @Body() b: any,
  ) {
    return this.service.addTimeOff(this.id(r), staffId, b);
  }
}
