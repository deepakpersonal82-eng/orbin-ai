import { Controller, Get, HttpCode, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/permissions.decorator';
import { NotificationsService } from './notifications.service';
@ApiTags('notifications')
@ApiBearerAuth()
@UseGuards(AuthGuard, PermissionsGuard)
@RequirePermissions('notifications.read')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly s: NotificationsService) {}
  private t(r: any) {
    return r.user.tenantId;
  }
  private u(r: any) {
    return r.user.sub;
  }
  @Get() list(@Req() r: any) {
    return this.s.list(this.t(r), this.u(r));
  }
  @Get('unread-count') unread(@Req() r: any) {
    return this.s.unread(this.t(r), this.u(r));
  }
  @Post('read') @HttpCode(200) read(@Req() r: any, @Query('id') id?: string) {
    return this.s.markRead(this.t(r), this.u(r), id);
  }
}
