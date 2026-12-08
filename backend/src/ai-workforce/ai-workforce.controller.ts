import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions as Perm } from '../auth/permissions.decorator';
import { AiWorkforceService } from './ai-workforce.service';

@ApiTags('ai-workforce')
@ApiBearerAuth()
@UseGuards(AuthGuard, PermissionsGuard)
@Controller('ai-employees')
export class AiWorkforceController {
  constructor(private readonly service: AiWorkforceService) {}
  private tenant(req: any) {
    return req.user.tenantId;
  }
  @Get() @Perm('ai.read') list(@Req() req: any) {
    return this.service.list(this.tenant(req));
  }
  @Post() @Perm('ai.manage') create(@Req() req: any, @Body() body: any) {
    return this.service.create(this.tenant(req), body);
  }
  @Get(':id') @Perm('ai.read') detail(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.detail(this.tenant(req), id);
  }
  @Put(':id/config') @Perm('ai.manage') config(@Req() req: any, @Param('id', ParseUUIDPipe) id: string, @Body() body: any) {
    return this.service.config(this.tenant(req), id, body);
  }
  @Get(':id/setup-progress') @Perm('ai.read') progress(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.progress(this.tenant(req), id);
  }
  @Post(':id/publish') @HttpCode(200) @Perm('ai.manage') publish(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.publish(this.tenant(req), id);
  }
  @Post(':id/activate') @HttpCode(200) @Perm('ai.manage') activate(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.activate(this.tenant(req), id);
  }
  @Post(':id/pause') @HttpCode(200) @Perm('ai.manage') pause(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.pause(this.tenant(req), id);
  }
  @Post(':id/resume') @HttpCode(200) @Perm('ai.manage') resume(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.resume(this.tenant(req), id);
  }
  @Patch(':id/routing') @Perm('ai.manage') routing(@Req() req: any, @Param('id', ParseUUIDPipe) id: string, @Body() body: any) {
    return this.service.routing(this.tenant(req), id, body);
  }
}
