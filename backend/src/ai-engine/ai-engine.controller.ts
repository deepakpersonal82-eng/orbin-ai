import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions as Perm } from '../auth/permissions.decorator';
import { AiEngineService } from './ai-engine.service';

@ApiTags('ai-engine')
@ApiBearerAuth()
@UseGuards(AuthGuard, PermissionsGuard)
@Controller('ai-employees')
export class AiEngineController {
  constructor(private readonly s: AiEngineService) {}
  @Post(':id/test') @HttpCode(200) @Perm('ai.test') test(@Req() r: any, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.s.test(r.user.tenantId, id, String(b?.message ?? ''));
  }
}
