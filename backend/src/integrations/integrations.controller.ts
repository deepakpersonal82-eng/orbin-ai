import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions as Perm } from '../auth/permissions.decorator';
import { IntegrationsService } from './integrations.service';

@ApiTags('integrations')
@ApiBearerAuth()
@UseGuards(AuthGuard, PermissionsGuard)
@Controller('integrations')
export class IntegrationsController {
  constructor(private readonly service: IntegrationsService) {}
  @Get() @Perm('tenant.read') list(@Req() r: any) {
    return this.service.list(r.user.tenantId);
  }
  @Put(':channel') @Perm('tenant.manage') configure(@Req() r: any, @Param('channel') channel: string, @Body() body: any) {
    return this.service.configure(r.user.tenantId, channel, body);
  }
  @Post(':id/test') @Perm('tenant.manage') test(@Req() r: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.test(r.user.tenantId, id);
  }
}
