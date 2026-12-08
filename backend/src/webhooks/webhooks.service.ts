import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { DatabaseService } from '../database/client';
import { isUuid } from '../common/validation';

@Injectable()
export class WebhooksService {
  constructor(private readonly db: DatabaseService) {}

  /**
   * Verifies `x-webhook-signature` = hex HMAC-SHA256 of the exact raw request body, enforces a 5-minute replay window
   * when `timestamp` (unix seconds) is present, and stores each provider event once.
   */
  async receive(provider: string, body: any, rawBody: Buffer | undefined, signature?: string) {
    const secret = process.env.WEBHOOK_SECRET;
    if (!secret) throw new UnauthorizedException('Webhook secret is not configured');
    if (!/^[a-z0-9_-]{1,50}$/.test(provider)) throw new BadRequestException('Invalid provider');
    const signed = rawBody ?? Buffer.from(JSON.stringify(body ?? {}));
    const expected = Buffer.from(createHmac('sha256', secret).update(signed).digest('hex'));
    // Compare byte lengths, not string lengths: a non-ASCII header has more bytes than characters and would make
    // timingSafeEqual throw (a 500) instead of failing verification.
    const received = Buffer.from(String(signature ?? '').replace(/^sha256=/, ''));
    if (received.length !== expected.length || !timingSafeEqual(received, expected))
      throw new UnauthorizedException('Invalid webhook signature');
    if (typeof body !== 'object' || body === null) throw new BadRequestException('Webhook body must be a JSON object');
    if (body.timestamp !== undefined) {
      const timestamp = Number(body.timestamp);
      if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp * 1000) > 300000)
        throw new UnauthorizedException('Webhook timestamp is outside the replay window');
    }
    const eventId = String(body.eventId ?? body.id ?? '').slice(0, 200);
    if (!eventId) throw new BadRequestException('Provider event id is required');
    return this.db.system(async () => {
      // The tenant hint comes from the provider payload; keep it only if it names a real tenant.
      const tenantId =
        isUuid(body.tenantId) && (await this.db.query('select 1 from tenants where id=$1', [body.tenantId])).rowCount
          ? body.tenantId
          : null;
      const inserted = await this.db.query(
        'insert into webhook_events(tenant_id,provider,provider_event_id,event_type,payload,signature_valid) values($1,$2,$3,$4,$5,true) on conflict(provider,provider_event_id) do nothing returning id',
        [tenantId, provider, eventId, String(body.type ?? 'unknown').slice(0, 100), JSON.stringify(body)],
      );
      return { accepted: true, duplicate: !inserted.rowCount, eventId };
    });
  }
}
