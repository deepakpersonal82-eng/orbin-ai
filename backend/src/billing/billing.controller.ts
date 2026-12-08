import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/permissions.decorator';
import { BillingService } from './billing.service';
@ApiTags('billing')
@ApiBearerAuth()
@UseGuards(AuthGuard, PermissionsGuard)
@Controller()
export class BillingController {
  constructor(private readonly service: BillingService) {}
  @Get('plans') plans() {
    return this.service.plans();
  }
  @Get('subscription') @RequirePermissions('billing.read') subscription(@Req() r: any) {
    return this.service.subscription(r.user.tenantId);
  }
  @Get('subscription/limits') @RequirePermissions('billing.read') limits(@Req() r: any) {
    return this.service.limits(r.user.tenantId);
  }
  @Get('usage') @RequirePermissions('billing.read') usage(@Req() r: any) {
    return this.service.usage(r.user.tenantId);
  }
  @Post('subscription/plan') @HttpCode(200) @RequirePermissions('billing.manage') change(@Req() r: any, @Body() b: any) {
    return this.service.change(r.user.tenantId, b?.planCode);
  }
  @Get('invoices') @RequirePermissions('billing.read') invoices(@Req() r: any) {
    return this.service.invoices(r.user.tenantId);
  }
  @Post('invoices/:id/refund') @HttpCode(200) @RequirePermissions('billing.manage') refund(
    @Req() r: any,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.refund(r.user.tenantId, id);
  }
}
