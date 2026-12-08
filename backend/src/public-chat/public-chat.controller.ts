import { Body, Controller, Get, Headers, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/permissions.decorator';
import { PublicChatService } from './public-chat.service';
import { PublicChatPolicyService } from './public-chat-policy.service';
import { LIMITS, RateLimit, RateLimitGuard } from '../common/rate-limit/rate-limit';

@ApiTags('public-chat')
@UseGuards(RateLimitGuard)
@Controller('public/chat')
export class PublicChatController {
  constructor(
    private readonly service: PublicChatService,
    private readonly policy: PublicChatPolicyService,
  ) {}

  @ApiBearerAuth()
  @UseGuards(AuthGuard, PermissionsGuard)
  @RequirePermissions('tenant.manage')
  @Post('config')
  configure(@Req() r: any, @Body() b: any) {
    return this.service.configure(r.user.tenantId, b);
  }

  @ApiHeader({ name: 'x-public-key', required: true })
  @RateLimit(LIMITS.chatSessionIp)
  @Post('sessions')
  async session(@Body() b: any, @Headers('x-public-key') key: string, @Headers('origin') origin?: string) {
    const tenantId = String(b?.tenantId ?? '');
    if (/^[0-9a-f-]{36}$/i.test(tenantId)) await this.policy.assertOrigin(tenantId, origin);
    return this.service.session(tenantId, key);
  }

  @ApiHeader({ name: 'x-chat-session-token', required: true })
  @RateLimit(LIMITS.chatMessageSession, LIMITS.chatMessageIp)
  @Post('sessions/:id/messages')
  message(@Param('id') id: string, @Headers('x-chat-session-token') token: string, @Body() b: any) {
    return this.service.message(id, token, b?.text);
  }

  @ApiHeader({ name: 'x-chat-session-token', required: true })
  @RateLimit(LIMITS.chatReadSession)
  @Get('sessions/:id/history')
  history(
    @Param('id') id: string,
    @Headers('x-chat-session-token') token: string,
    @Query('before') before?: string,
    @Query('limit') limit?: string,
  ) {
    return this.service.history(id, token, before, limit);
  }
}
