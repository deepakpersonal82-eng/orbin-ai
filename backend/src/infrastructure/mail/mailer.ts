import { Logger } from '@nestjs/common';
import { SmtpClient, type SmtpOptions } from './smtp';

export type MailMessage = { to: string; subject: string; text: string };

export interface Mailer {
  /** Identifier recorded in logs (`mock`, `log`, `smtp`). */
  readonly name: string;
  send(message: MailMessage): Promise<void>;
}

/** Keeps messages in memory. Tests only. */
export class MockMailer implements Mailer {
  readonly name = 'mock';
  readonly sent: MailMessage[] = [];
  async send(message: MailMessage) {
    this.sent.push(message);
  }
}

/** Development: logs that a message was sent, never its content (it can contain one-time tokens). */
export class LogMailer implements Mailer {
  readonly name = 'log';
  private readonly logger = new Logger('Mail');
  async send(message: MailMessage) {
    this.logger.log(`Email "${message.subject}" to ${message.to.replace(/^(.).*(@.*)$/, '$1***$2')} (MAIL_PROVIDER=log: not delivered)`);
  }
}

export class SmtpMailer implements Mailer {
  readonly name = 'smtp';
  constructor(private readonly options: SmtpOptions) {}
  send(message: MailMessage) {
    return new SmtpClient(this.options).send(message);
  }
}

export function createMailer(env: NodeJS.ProcessEnv = process.env): Mailer {
  const provider = env.MAIL_PROVIDER ?? 'mock';
  if (provider === 'smtp') {
    const port = Number(env.SMTP_PORT ?? 587);
    const secure =
      ['true', '1', 'yes', 'on'].includes(String(env.SMTP_SECURE ?? '').toLowerCase()) || (env.SMTP_SECURE === undefined && port === 465);
    return new SmtpMailer({
      host: String(env.SMTP_HOST),
      port,
      secure,
      requireTls: !['false', '0', 'no', 'off'].includes(String(env.SMTP_REQUIRE_TLS ?? '').toLowerCase()),
      user: env.SMTP_USER || undefined,
      pass: env.SMTP_PASS || undefined,
      from: String(env.MAIL_FROM),
      timeoutMs: Number(env.SMTP_TIMEOUT_MS ?? 15000),
    });
  }
  return provider === 'log' ? new LogMailer() : new MockMailer();
}
