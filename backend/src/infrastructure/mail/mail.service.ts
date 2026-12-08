import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Mailer, MailMessage } from './mailer';

export const MAIL_EVENT = 'mail.send';

export type MailTemplate =
  | { kind: 'verify_email'; token: string }
  | { kind: 'reset_password'; token: string }
  | { kind: 'invitation'; token: string; businessName: string; role: string }
  | { kind: 'customer_code'; code: string; businessName: string };

/** Renders a template. Links point at APP_PUBLIC_URL, with the one-time token in the query string. */
export function renderMail(template: MailTemplate, appUrl: string): Omit<MailMessage, 'to'> {
  const link = (path: string, token: string) => `${appUrl.replace(/\/$/, '')}${path}?token=${encodeURIComponent(token)}`;
  switch (template.kind) {
    case 'verify_email':
      return {
        subject: 'Verify your email address',
        text: `Welcome to ORBIN.\n\nConfirm your email address within 24 hours:\n${link('/verify-email', template.token)}\n\nIf you did not create an account, ignore this email.`,
      };
    case 'reset_password':
      return {
        subject: 'Reset your password',
        text: `Someone asked to reset the password of your ORBIN account.\n\nChoose a new password within 30 minutes:\n${link('/reset-password', template.token)}\n\nIf it was not you, ignore this email; your password stays the same.`,
      };
    case 'invitation':
      return {
        subject: `You are invited to join ${template.businessName}`,
        text: `${template.businessName} invited you to ORBIN as ${template.role}.\n\nAccept the invitation within 7 days:\n${link('/accept-invitation', template.token)}`,
      };
    case 'customer_code':
      return {
        subject: `Your ${template.businessName} verification code`,
        text: `Your verification code is ${template.code}.\n\nIt is valid for 10 minutes. Enter it in the chat with ${template.businessName}. If you did not ask for it, ignore this email.`,
      };
  }
}

/**
 * Sends email through the transactional outbox: `enqueue` writes the message in the caller's transaction (so a token
 * and the email about it commit together), and OutboxWorker delivers it with retries.
 *
 * Messages contain one-time tokens, so the stored payload is encrypted (AES-256-GCM, key derived from
 * MAIL_ENCRYPTION_KEY or else JWT_ACCESS_SECRET) and replaced by a redacted marker once delivered.
 */
@Injectable()
export class MailService {
  private readonly key: Buffer;

  constructor(
    @Inject('MAILER') private readonly mailer: Mailer,
    private readonly config: ConfigService,
  ) {
    const secret = this.config.get<string>('MAIL_ENCRYPTION_KEY') || this.config.getOrThrow<string>('JWT_ACCESS_SECRET');
    this.key = Buffer.from(hkdfSync('sha256', secret, 'orbin-outbox-mail', 'mail-payload-v1', 32));
  }

  get provider() {
    return this.mailer.name;
  }

  async enqueue(client: PoolClient, tenantId: string | null, to: string, template: MailTemplate) {
    const appUrl = this.config.get<string>('APP_PUBLIC_URL') || `http://localhost:${this.config.get<number>('PORT') ?? 3000}`;
    const message: MailMessage = { to, ...renderMail(template, appUrl) };
    await client.query('insert into outbox_events(tenant_id,event_type,payload) values($1,$2,$3)', [
      tenantId,
      MAIL_EVENT,
      JSON.stringify({ kind: template.kind, sealed: this.seal(message) }),
    ]);
  }

  /** Sends a queued message. Throws on failure so the outbox retries it. */
  async deliver(payload: { sealed?: string }) {
    if (!payload?.sealed) return; // already delivered and redacted
    await this.mailer.send(this.open(payload.sealed));
  }

  seal(message: MailMessage): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const data = Buffer.concat([cipher.update(JSON.stringify(message), 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
  }

  open(sealed: string): MailMessage {
    const [iv, tag, data] = sealed.split('.').map((part) => Buffer.from(part, 'base64'));
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8'));
  }
}
