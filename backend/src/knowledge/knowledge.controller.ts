import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions as Perm } from '../auth/permissions.decorator';
import { KnowledgeService } from './knowledge.service';

@ApiTags('knowledge')
@ApiBearerAuth()
@UseGuards(AuthGuard, PermissionsGuard)
@Controller('knowledge')
export class KnowledgeController {
  constructor(private readonly s: KnowledgeService) {}
  private t(r: any) {
    return r.user.tenantId;
  }
  @Get('sources') @Perm('knowledge.read') list(@Req() r: any) {
    return this.s.list(this.t(r));
  }
  @Post('sources') @Perm('knowledge.manage') create(@Req() r: any, @Body() b: any) {
    return this.s.create(this.t(r), b);
  }
  @Post('documents') @Perm('knowledge.manage') document(@Req() r: any, @Body() b: any) {
    return this.s.document(this.t(r), b);
  }
  @Post('documents/upload') @Perm('knowledge.manage') async upload(@Req() r: any) {
    const file = await r.file();
    if (!file) return this.s.uploadError();
    return this.s.upload(this.t(r), file);
  }
  @Post('websites') @Perm('knowledge.manage') website(@Req() r: any, @Body() b: any) {
    return this.s.website(this.t(r), b);
  }
  @Get('documents/:id/download') @Perm('knowledge.read') async download(
    @Req() r: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() response: any,
  ) {
    const file = await this.s.download(this.t(r), id);
    response.header('Content-Type', file.mimeType);
    response.header('Content-Disposition', `attachment; filename="${file.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}"`);
    return response.send(file.content);
  }
  @Get('test-search') @Perm('knowledge.read') search(@Req() r: any, @Query('q') q: string) {
    return this.s.search(this.t(r), q ?? '');
  }
  @Post('sources/:id/approve') @HttpCode(200) @Perm('knowledge.manage') approve(@Req() r: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.s.approve(this.t(r), id);
  }
  @Delete('sources/:id') @Perm('knowledge.manage') remove(@Req() r: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.s.remove(this.t(r), id);
  }
}
