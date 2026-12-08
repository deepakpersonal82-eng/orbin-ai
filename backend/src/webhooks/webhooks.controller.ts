import { Body, Controller, Headers, HttpCode, Param, Post, Req } from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { WebhooksService } from './webhooks.service';

@ApiTags('webhooks')
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly s: WebhooksService) {}

  @ApiHeader({ name: 'x-webhook-signature', required: true, description: 'hex HMAC-SHA256 of the raw body' })
  @Post(':provider')
  @HttpCode(200)
  receive(@Param('provider') provider: string, @Headers('x-webhook-signature') signature: string, @Body() body: any, @Req() req: any) {
    return this.s.receive(provider, body, req.rawBody, signature);
  }
}
