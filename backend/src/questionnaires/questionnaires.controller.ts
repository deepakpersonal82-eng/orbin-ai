import { Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions as Perm } from '../auth/permissions.decorator';
import { PlatformGuard } from '../platform/platform.guard';
import { QuestionnairesService } from './questionnaires.service';

function revision(b: any) {
  return b?.revision === undefined ? 0 : Number(b.revision);
}

@ApiTags('questionnaires')
@ApiBearerAuth()
@UseGuards(AuthGuard, PermissionsGuard)
@Controller('questionnaires')
export class QuestionnairesController {
  constructor(private readonly s: QuestionnairesService) {}
  private t(r: any) {
    return r.user.tenantId;
  }

  @Get() @Perm('tenant.read') root(@Req() r: any) {
    return this.s.root(this.t(r));
  }
  @Get('templates') @Perm('tenant.read') templates() {
    return this.s.templates();
  }
  @Get('templates/:code/current') @Perm('tenant.read') current(@Param('code') code: string) {
    return this.s.current(code);
  }
  @Get('versions/:id/progress') @Perm('tenant.read') progress(@Req() r: any, @Param('id') id: string) {
    return this.s.progress(this.t(r), id);
  }
  @Get('versions/:id/answers') @Perm('tenant.read') answers(@Req() r: any, @Param('id') id: string) {
    return this.s.answers(this.t(r), id);
  }
  @Patch('versions/:id/answers') @Perm('tenant.manage') save(@Req() r: any, @Param('id') id: string, @Body() b: any) {
    return this.s.save(this.t(r), id, b?.answers ?? {}, revision(b));
  }
  @Patch('versions/:id/answers/:questionId') @Perm('tenant.manage') patchAnswer(
    @Req() r: any,
    @Param('id') id: string,
    @Param('questionId') questionId: string,
    @Body() b: any,
  ) {
    return this.s.patchAnswer(this.t(r), id, questionId, b?.value, revision(b));
  }
  @Post('versions/:id/submit') @Perm('tenant.manage') submit(@Req() r: any, @Param('id') id: string) {
    return this.s.submit(this.t(r), id);
  }
  @Post('versions/:id/approve') @Perm('tenant.manage') approve(@Req() r: any, @Param('id') id: string) {
    return this.s.approve(this.t(r), id);
  }
}

/** Questionnaire templates are shared by every tenant, so authoring them is a platform operation. */
@ApiTags('platform-questionnaires')
@ApiBearerAuth()
@UseGuards(AuthGuard, PlatformGuard)
@Controller('platform/questionnaires')
export class PlatformQuestionnairesController {
  constructor(private readonly s: QuestionnairesService) {}
  @Get('templates') templates() {
    return this.s.templates();
  }
  @Post('templates') createTemplate(@Body() b: any) {
    return this.s.createTemplate(b);
  }
  @Get('templates/:code') template(@Param('code') code: string) {
    return this.s.template(code);
  }
  @Post('templates/:code/versions') version(@Param('code') code: string, @Body() b: any) {
    return this.s.createVersion(code, b?.sections);
  }
  @Post('versions/:id/publish') publish(@Param('id') id: string) {
    return this.s.publish(id);
  }
}
