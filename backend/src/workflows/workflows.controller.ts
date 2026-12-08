import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions as Perm } from '../auth/permissions.decorator';
import { WorkflowsService } from './workflows.service';
@ApiTags('workflows')
@ApiBearerAuth()
@UseGuards(AuthGuard, PermissionsGuard)
@Controller('workflows')
export class WorkflowsController {
  constructor(private readonly service: WorkflowsService) {}
  @Get() @Perm('workflows.read') list(@Req() r: any) {
    return this.service.list(r.user.tenantId);
  }
  @Get(':id') @Perm('workflows.read') detail(@Req() r: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.detail(r.user.tenantId, id);
  }
  @Post() @Perm('workflows.manage') create(@Req() r: any, @Body() b: any) {
    return this.service.create(r.user.tenantId, r.user.sub, b ?? {});
  }
  @Patch(':id') @Perm('workflows.manage') update(@Req() r: any, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.service.update(r.user.tenantId, id, b ?? {});
  }
  @Post(':id/publish') @Perm('workflows.manage') publish(@Req() r: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.publish(r.user.tenantId, id, r.user.sub);
  }
  @Post(':id/execute') @Perm('workflows.manage') execute(@Req() r: any, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.service.execute(r.user.tenantId, id, r.user.sub, b ?? {});
  }
}
