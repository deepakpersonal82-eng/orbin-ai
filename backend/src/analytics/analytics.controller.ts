import { Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/permissions.decorator';
import { AnalyticsService } from './analytics.service';
@ApiTags('analytics')
@ApiBearerAuth()
@UseGuards(AuthGuard, PermissionsGuard)
@RequirePermissions('analytics.read.all')
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly s: AnalyticsService) {}
  @Get('overview') overview(@Req() r: any, @Query('from') f?: string, @Query('to') t?: string) {
    return this.s.overview(r.user.tenantId, f, t);
  }
  @Get('trends') trends(@Req() r: any, @Query('from') f?: string, @Query('to') t?: string) {
    return this.s.trends(r.user.tenantId, f, t);
  }
  @Get('exports/trends.csv') async trendsCsv(@Req() r: any, @Res() response: any, @Query('from') f?: string, @Query('to') t?: string) {
    const csv = await this.s.exportCsv(r.user.tenantId, f, t);
    response.header('Content-Type', 'text/csv; charset=utf-8');
    response.header('Content-Disposition', 'attachment; filename="orbin-analytics-trends.csv"');
    return response.send(csv);
  }
  @Get('exports/trends.pdf') async trendsPdf(@Req() r: any, @Res() response: any, @Query('from') f?: string, @Query('to') t?: string) {
    const pdf = await this.s.exportPdf(r.user.tenantId, f, t);
    response.header('Content-Type', 'application/pdf');
    response.header('Content-Disposition', 'attachment; filename="orbin-analytics-trends.pdf"');
    return response.send(pdf);
  }
}
