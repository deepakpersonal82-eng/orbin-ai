import { Controller, Get, Param, ParseUUIDPipe, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { PlatformGuard } from './platform.guard';
import { PlatformPrivacyService } from './platform-privacy.service';
@ApiTags('platform-privacy')
@ApiBearerAuth()
@UseGuards(AuthGuard, PlatformGuard)
@Controller('platform')
export class PlatformPrivacyController {
  constructor(private readonly privacy: PlatformPrivacyService) {}
  @Get('tenants/:id/export') export(@Req() r: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.privacy.exportTenant(id, r.user.sub);
  }
}
