import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions as Perm } from '../auth/permissions.decorator';
import { CrmService } from './crm.service';

@ApiTags('crm')
@ApiBearerAuth()
@UseGuards(AuthGuard, PermissionsGuard)
@Controller()
export class CrmController {
  constructor(private readonly s: CrmService) {}
  private t(r: any) {
    return r.user.tenantId;
  }
  @Get('customers') @Perm('customers.read.all') customers(@Req() r: any) {
    return this.s.customers(this.t(r));
  }
  @Post('customers') @Perm('customers.manage') createCustomer(@Req() r: any, @Body() b: any) {
    return this.s.createCustomer(this.t(r), b);
  }
  @Get('customers/:id') @Perm('customers.read.all') customer(@Req() r: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.s.customer(this.t(r), id);
  }
  @Get('customers/:id/notes') @Perm('customers.read.all') notes(@Req() r: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.s.notes(this.t(r), id);
  }
  @Post('customers/:id/notes') @Perm('customers.manage') addNote(@Req() r: any, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.s.addNote(this.t(r), r.user.sub, id, b);
  }
  @Get('customers/:id/consents') @Perm('customers.read.all') consents(@Req() r: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.s.consents(this.t(r), id);
  }
  @Post('customers/:id/consents') @Perm('customers.manage') consent(@Req() r: any, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.s.setConsent(this.t(r), id, b);
  }
  @Post('customers/:id/callbacks') @Perm('customers.manage') callback(
    @Req() r: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: any,
  ) {
    return this.s.createCallback(this.t(r), r.user.sub, id, b);
  }
  @Get('customer-tags') @Perm('customers.read.all') tags(@Req() r: any) {
    return this.s.tags(this.t(r));
  }
  @Put('customers/:id/tags') @Perm('customers.manage') setTags(@Req() r: any, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.s.setTags(this.t(r), id, b);
  }
  @Get('customers/:id/callbacks') @Perm('customers.read.all') callbacks(@Req() r: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.s.callbacks(this.t(r), id);
  }
  @Patch('customers/:id/assignment') @Perm('customers.manage') assignCustomer(
    @Req() r: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: any,
  ) {
    return this.s.assignCustomer(this.t(r), id, b);
  }
  @Get('leads') @Perm('leads.read') leads(@Req() r: any, @Query('stage') stage?: string) {
    return this.s.leads(this.t(r), stage);
  }
  @Post('leads') @Perm('leads.manage') createLead(@Req() r: any, @Body() b: any) {
    return this.s.createLead(this.t(r), b);
  }
  @Patch('leads/:id/stage') @Perm('leads.manage') leadStage(@Req() r: any, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.s.updateLeadStage(this.t(r), id, b);
  }
  @Patch('leads/:id/assignment') @Perm('leads.manage') assignLead(@Req() r: any, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.s.assignLead(this.t(r), id, b);
  }
  @Get('conversations') @Perm('conversations.read.all') conversations(@Req() r: any) {
    return this.s.conversations(this.t(r));
  }
  @Get('conversations/:id/messages') @Perm('conversations.read.all') messages(
    @Req() r: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('before') before?: string,
    @Query('limit') limit?: string,
  ) {
    return this.s.messages(this.t(r), id, before, limit);
  }
  @Post('conversations/:id/messages') @Perm('conversations.reply') reply(
    @Req() r: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: any,
  ) {
    return this.s.reply(this.t(r), id, b);
  }
  @Post('conversations/:id/handover') @HttpCode(200) @Perm('conversations.reply') handover(
    @Req() r: any,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.s.handover(this.t(r), id);
  }
  @Post('conversations/:id/return-to-ai') @HttpCode(200) @Perm('conversations.reply') returnToAi(
    @Req() r: any,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.s.returnToAi(this.t(r), id);
  }
  @Patch('conversations/:id/assignment') @Perm('conversations.reply') assignConversation(
    @Req() r: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: any,
  ) {
    return this.s.assignConversation(this.t(r), id, b);
  }
}
