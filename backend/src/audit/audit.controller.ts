import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/permissions.decorator';
import { AuditService } from './audit.service';
@ApiTags('audit')
@ApiBearerAuth()
@UseGuards(AuthGuard, PermissionsGuard)
@RequirePermissions('audit.read')
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly s: AuditService) {}
  @Get() list(@Req() r: any, @Query('limit') limit?: string) {
    return this.s.list(r.user.tenantId, Number(limit ?? 50));
  }
}
