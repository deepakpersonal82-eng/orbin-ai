import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions as Perm } from '../auth/permissions.decorator';
import { AgentApprovalsService } from './agent-approvals.service';
@ApiTags('agent-approvals')
@ApiBearerAuth()
@UseGuards(AuthGuard, PermissionsGuard)
@Controller()
export class AgentApprovalsController {
  constructor(private readonly service: AgentApprovalsService) {}
  @Get('approvals') @Perm('approvals.read') list(@Req() r: any, @Query('status') status?: string, @Query('limit') limit?: string) {
    return this.service.list(r.user.tenantId, status, limit);
  }
  @Get('approvals/:id') @Perm('approvals.read') detail(@Req() r: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.detail(r.user.tenantId, id);
  }
  @Post('approvals') @Perm('approvals.manage') create(@Req() r: any, @Body() b: any) {
    return this.service.create(r.user.tenantId, r.user.sub, b ?? {});
  }
  @Post('approvals/:id/approve') @Perm('approvals.decide') approve(@Req() r: any, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.service.decide(r.user.tenantId, r.user.sub, id, 'approved', b?.reason);
  }
  @Post('approvals/:id/reject') @Perm('approvals.decide') reject(@Req() r: any, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.service.decide(r.user.tenantId, r.user.sub, id, 'rejected', b?.reason);
  }
  @Post('approvals/:id/cancel') @Perm('approvals.manage') cancel(@Req() r: any, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.service.decide(r.user.tenantId, r.user.sub, id, 'cancelled', b?.reason);
  }
  @Post('approvals/:id/reassign') @Perm('approvals.manage') reassign(
    @Req() r: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: any,
  ) {
    return this.service.reassign(r.user.tenantId, r.user.sub, id, b?.userId);
  }
  @Get('approvals/:id/history') @Perm('approvals.read') history(@Req() r: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.history(r.user.tenantId, id);
  }
  @Get('approval-policies') @Perm('approvals.read') policies(@Req() r: any) {
    return this.service.policies(r.user.tenantId);
  }
  @Post('approval-policies') @Perm('approvals.manage') createPolicy(@Req() r: any, @Body() b: any) {
    return this.service.createPolicy(r.user.tenantId, r.user.sub, b ?? {});
  }
  @Patch('approval-policies/:id') @Perm('approvals.manage') updatePolicy(
    @Req() r: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: any,
  ) {
    return this.service.updatePolicy(r.user.tenantId, id, b ?? {});
  }
}
