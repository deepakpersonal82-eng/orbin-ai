import { Injectable, UnauthorizedException } from '@nestjs/common';
import { DatabaseService } from '../database/client';

/** True when `origin` (e.g. https://shop.example.com) matches an allowed entry (full origin or bare host). */
export function originAllowed(origin: string | undefined, allowed: string[]): boolean {
  if (!allowed.length) return true;
  if (!origin) return false;
  let host: string;
  try {
    host = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  return allowed.some((entry) => {
    const value = entry.trim().toLowerCase().replace(/\/$/, '');
    return value === origin.toLowerCase().replace(/\/$/, '') || value === host;
  });
}

@Injectable()
export class PublicChatPolicyService {
  constructor(private readonly db: DatabaseService) {}

  async assertOrigin(tenantId: string, origin?: string) {
    const r = await this.db.asTenant(tenantId, () =>
      this.db.query('select allowed_domains from public_chat_configs where tenant_id=$1 and enabled=true', [tenantId]),
    );
    if (!r.rowCount) throw new UnauthorizedException('Public chat is not configured');
    if (!originAllowed(origin, r.rows[0].allowed_domains ?? []))
      throw new UnauthorizedException('Origin is not allowed for this public chat');
  }
}
