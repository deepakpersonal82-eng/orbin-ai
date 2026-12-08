import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { AuthGuard } from './auth.guard';
import { LIMITS, RateLimit, RateLimitGuard } from '../common/rate-limit/rate-limit';

@ApiTags('auth')
@UseGuards(RateLimitGuard)
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @RateLimit(LIMITS.register) @Post('register') register(@Body() body: any) {
    return this.auth.register(body ?? {});
  }
  @RateLimit(LIMITS.tokenIp) @Post('invitations/accept') @HttpCode(200) acceptInvitation(@Body() body: any) {
    return this.auth.acceptInvitation(body?.token, body?.password);
  }
  @RateLimit(LIMITS.loginAccount, LIMITS.loginIp) @Post('login') @HttpCode(200) login(@Body() body: any) {
    return this.auth.login(body?.email, body?.password);
  }
  @RateLimit(LIMITS.refreshIp) @Post('refresh') @HttpCode(200) refresh(@Body() body: any) {
    return this.auth.refresh(body?.refreshToken);
  }
  @Post('logout') @HttpCode(200) logout(@Body() body: any) {
    return this.auth.logout(body?.refreshToken);
  }
  @RateLimit(LIMITS.emailAddress, LIMITS.emailIp) @Post('forgot-password') @HttpCode(200) forgot(@Body() body: any) {
    return this.auth.forgotPassword(body?.email);
  }
  @RateLimit(LIMITS.tokenIp) @Post('reset-password') @HttpCode(200) reset(@Body() body: any) {
    return this.auth.resetPassword(body?.token, body?.password);
  }
  @RateLimit(LIMITS.tokenIp) @Post('verify-email') @HttpCode(200) verify(@Body() body: any) {
    return this.auth.verifyEmail(body?.token);
  }
  @RateLimit(LIMITS.emailAddress, LIMITS.emailIp) @Post('resend-verification') @HttpCode(200) resend(@Body() body: any) {
    return this.auth.resendVerification(body?.email);
  }

  @ApiBearerAuth() @UseGuards(AuthGuard) @Post('logout-all') @HttpCode(200) logoutAll(@Req() req: any) {
    return this.auth.logoutAll(req.user.sub);
  }
  @ApiBearerAuth() @UseGuards(AuthGuard) @Get('me') me(@Req() req: any) {
    return this.auth.me(req.user);
  }
  @ApiBearerAuth() @UseGuards(AuthGuard) @Get('sessions') sessions(@Req() req: any) {
    return this.auth.sessions(req.user.sub);
  }
  @ApiBearerAuth() @UseGuards(AuthGuard) @Delete('sessions/:id') revokeSession(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.auth.revokeSession(req.user.sub, id);
  }
  @ApiBearerAuth() @UseGuards(AuthGuard) @Patch('profile') profile(@Req() req: any, @Body() body: any) {
    return this.auth.updateProfile(req.user.sub, body ?? {});
  }
  @ApiBearerAuth() @UseGuards(AuthGuard) @Post('change-password') @HttpCode(200) changePassword(@Req() req: any, @Body() body: any) {
    return this.auth.changePassword(req.user.sub, body?.currentPassword, body?.newPassword);
  }
  @ApiBearerAuth() @UseGuards(AuthGuard) @Post('switch-tenant') @HttpCode(200) switchTenant(@Req() req: any, @Body() body: any) {
    return this.auth.switchTenant(req.user.sub, body?.tenantId);
  }
}
