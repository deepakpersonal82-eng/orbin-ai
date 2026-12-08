import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { PlatformGuard } from './platform.guard';
import { PlatformService } from './platform.service';
import { LIMITS, RateLimit, RateLimitGuard } from '../common/rate-limit/rate-limit';

@ApiTags('platform')
@ApiBearerAuth()
@UseGuards(RateLimitGuard, AuthGuard, PlatformGuard)
@Controller('platform')
export class PlatformController {
  constructor(
    private readonly s: PlatformService,
  ) {}
  @Get('categories') categories() {
    return this.s.categories();
  }
  @Post('categories') createCategory(@Req() r: any, @Body() b: any) {
    return this.s.createCategory(b, r.user.sub);
  }
  @Patch('categories/:id') updateCategory(@Req() r: any, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.s.updateCategory(id, b, r.user.sub);
  }
  @Get('overview') overview() {
    return this.s.overview();
  }
  @Get('audit-logs') auditLogs(@Query('limit') limit?: string) {
    return this.s.auditLogs(limit);
  }
  @Get('tenants/:id') tenant(@Param('id', ParseUUIDPipe) id: string) {
    return this.s.tenant(id);
  }
  @Get('tenants') tenants() {
    return this.s.tenants();
  }
  @Post('tenants/:id/suspend') @HttpCode(200) suspend(@Req() r: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.s.state(id, 'suspended', r.user.sub);
  }
  @Post('tenants/:id/reactivate') @HttpCode(200) reactivate(@Req() r: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.s.state(id, 'active', r.user.sub);
  }
  @Post('tenants/:id/category') @HttpCode(200) changeCategory(@Req() r: any, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.s.changeCategory(id, b, r.user.sub);
  }
  @Get('tenants/:id/usage') usage(@Param('id', ParseUUIDPipe) id: string) {
    return this.s.usage(id);
  }
  @Get('health/metrics') metrics() {
    return this.s.metrics();
  }
}
