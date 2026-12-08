import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { PlatformGuard } from './platform.guard';
import { PrivacyRequestService } from './privacy-request.service';

@ApiTags('privacy')
@ApiBearerAuth()
@UseGuards(AuthGuard, PlatformGuard)
@Controller('platform/privacy-requests')
export class PrivacyRequestController {
  constructor(private readonly service: PrivacyRequestService) {}
  @Post() create(@Req() r: any, @Body() b: any) {
    return this.service.create(b?.tenantId, r.user.sub, b?.type, b?.reason);
  }
  @Get(':tenantId') list(@Param('tenantId', ParseUUIDPipe) tenantId: string) {
    return this.service.list(tenantId);
  }
  @Get(':id/status') status(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.status(id);
  }
  @Get(':id/download') async download(@Param('id', ParseUUIDPipe) id: string, @Res() response: any) {
    const file = await this.service.download(id);
    response.header('Content-Type', 'application/x-ndjson');
    response.header('Content-Disposition', `attachment; filename="${file.filename}"`);
    return response.send(file.content);
  }
  @Post(':id/decision') @HttpCode(200) decision(@Req() r: any, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.service.update(id, b?.status, r.user.sub);
  }
}
