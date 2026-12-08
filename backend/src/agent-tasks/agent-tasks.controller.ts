import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions as Perm } from '../auth/permissions.decorator';
import { AgentTasksService } from './agent-tasks.service';

@ApiTags('agent-tasks')
@ApiBearerAuth()
@UseGuards(AuthGuard, PermissionsGuard)
@Controller('agent-tasks')
export class AgentTasksController {
  constructor(private readonly service: AgentTasksService) {}
  @Get() @Perm('tasks.read') list(@Req() req: any, @Query('status') status?: string, @Query('limit') limit?: string) {
    return this.service.list(req.user.tenantId, status, limit);
  }
  @Get(':id') @Perm('tasks.read') detail(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.detail(req.user.tenantId, id);
  }
  @Post() @Perm('tasks.manage') create(@Req() req: any, @Body() body: any) {
    return this.service.create(req.user.tenantId, req.user.sub, body ?? {});
  }
  @Patch(':id/transition') @Perm('tasks.manage') transition(@Req() req: any, @Param('id', ParseUUIDPipe) id: string, @Body() body: any) {
    return this.service.transition(req.user.tenantId, req.user.sub, id, body ?? {});
  }
  @Post(':id/cancel') @Perm('tasks.manage') cancel(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.transition(req.user.tenantId, req.user.sub, id, { status: 'cancelled' });
  }
}
