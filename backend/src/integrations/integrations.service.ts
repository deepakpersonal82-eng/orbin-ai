import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { DatabaseService } from '../database/client';
import { optBool, optString } from '../common/validation';

import { integrationProvider } from '../meta/options';

function seal(value: unknown) {
  const key = createHash('sha256')
    .update(process.env.CREDENTIAL_ENCRYPTION_KEY || process.env.JWT_ACCESS_SECRET || '')
    .digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value ?? {}), 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString('base64url')).join('.');
}

@Injectable()
export class IntegrationsService {
  constructor(private readonly db: DatabaseService) {}

  async list(tenantId: string) {
    return (
      await this.db.query(
        'select id,channel,provider,status,config,last_error,last_checked_at,created_at,updated_at from tenant_integrations where tenant_id=$1 order by channel',
        [tenantId],
      )
    ).rows;
  }

  async configure(tenantId: string, channelInput: string, body: any) {
    const channel = channelInput.trim().toLowerCase();
    const provider = optString(body, 'provider', 50)?.toLowerCase();
    const known = provider ? integrationProvider(channel, provider) : undefined;
    if (!known) throw new BadRequestException('Unsupported integration channel or provider');
    const credentials = body?.credentials;
    if (credentials !== undefined && (typeof credentials !== 'object' || credentials === null || Array.isArray(credentials)))
      throw new BadRequestException('credentials must be an object');
    const enabled = optBool(body, 'enabled') ?? false;
    // Every simulated provider (mock, fake) is refused in production, not only "mock".
    if (enabled && known.simulated && process.env.NODE_ENV === 'production')
      throw new ConflictException('Simulated integrations are not allowed in production');
    const config = typeof body?.config === 'object' && body.config !== null && !Array.isArray(body.config) ? body.config : {};
    return (
      await this.db.query(
        'insert into tenant_integrations(tenant_id,channel,provider,status,encrypted_credentials,config) values($1,$2,$3,$4,$5,$6) on conflict(tenant_id,channel) do update set provider=excluded.provider,status=excluded.status,encrypted_credentials=coalesce(excluded.encrypted_credentials,tenant_integrations.encrypted_credentials),config=excluded.config,last_error=null,updated_at=now() returning id,channel,provider,status,config,last_checked_at,updated_at',
        [
          tenantId,
          channel,
          provider,
          enabled ? 'configured' : 'disabled',
          credentials === undefined ? null : seal(credentials),
          JSON.stringify(config),
        ],
      )
    ).rows[0];
  }

  async test(tenantId: string, id: string) {
    const row = (
      await this.db.query('select id,channel,provider,status,encrypted_credentials from tenant_integrations where tenant_id=$1 and id=$2', [
        tenantId,
        id,
      ])
    ).rows[0];
    if (!row) throw new NotFoundException('Integration not found');
    if (row.status === 'disabled') throw new ConflictException('Integration is disabled');
    const simulated = integrationProvider(row.channel, row.provider)?.simulated ?? false;
    if (!simulated)
      throw new ConflictException({ code: 'PROVIDER_ADAPTER_NOT_CONFIGURED', message: `No live ${row.provider} adapter is configured` });
    await this.db.query(
      "update tenant_integrations set status='active',last_error=null,last_checked_at=now(),updated_at=now() where tenant_id=$1 and id=$2",
      [tenantId, id],
    );
    return { id, channel: row.channel, provider: row.provider, ok: true, simulated };
  }
}
