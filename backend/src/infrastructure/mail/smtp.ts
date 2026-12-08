import { randomUUID } from 'node:crypto';
import * as net from 'node:net';
import * as tls from 'node:tls';
import type { MailMessage } from './mailer';

export type SmtpOptions = {
  host: string;
  port: number;
  /** Implicit TLS from the first byte (port 465). Otherwise the connection is upgraded with STARTTLS when offered. */
  secure: boolean;
  /** Refuse to send (and to authenticate) over a connection that is not encrypted. */
  requireTls: boolean;
  user?: string;
  pass?: string;
  from: string;
  timeoutMs: number;
  /** Name sent in EHLO. */
  clientName?: string;
  /** Extra TLS options, e.g. a private CA in tests. Certificates are always verified. */
  tls?: Pick<tls.ConnectionOptions, 'ca' | 'servername'>;
};

type Reply = { code: number; lines: string[] };

/** Minimal SMTP client (RFC 5321) with STARTTLS (RFC 3207) and AUTH PLAIN/LOGIN (RFC 4954). One connection per message. */
export class SmtpClient {
  private socket!: net.Socket;
  private buffer = '';
  private waiting?: { resolve: (reply: Reply) => void; reject: (error: Error) => void };
  private failure?: Error;

  constructor(private readonly options: SmtpOptions) {}

  async send(message: MailMessage): Promise<void> {
    assertHeaderSafe(message.to, 'recipient');
    assertHeaderSafe(message.subject, 'subject');
    const from = parseAddress(this.options.from);
    const to = parseAddress(message.to);
    try {
      await this.connect();
      await this.expect(220);
      let features = await this.ehlo();
      if (!this.encrypted) {
        if (features.some((f) => /^STARTTLS\b/i.test(f))) {
          await this.command('STARTTLS', 220);
          await this.upgrade();
          features = await this.ehlo();
        } else if (this.options.requireTls) {
          throw new Error('SMTP server does not offer STARTTLS and SMTP_REQUIRE_TLS is on');
        }
      }
      if (this.options.user) await this.authenticate(features);
      await this.command(`MAIL FROM:<${from}>`, 250);
      await this.command(`RCPT TO:<${to}>`, [250, 251]);
      await this.command('DATA', 354);
      await this.command(`${buildMessage(this.options.from, message)}\r\n.`, 250);
      await this.command('QUIT', 221).catch(() => undefined);
    } finally {
      this.socket?.destroy();
    }
  }

  private get encrypted() {
    return this.socket instanceof tls.TLSSocket;
  }

  private connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const { host, port, timeoutMs } = this.options;
      const onError = (error: Error) => reject(error);
      this.socket = this.options.secure
        ? tls.connect({ host, port, servername: host, ...this.options.tls }, () => resolve())
        : net.connect({ host, port }, () => resolve());
      this.socket.once('error', onError);
      this.attach();
      this.socket.setTimeout(timeoutMs, () => this.fail(new Error('SMTP connection timed out')));
    });
  }

  private upgrade(): Promise<void> {
    return new Promise((resolve, reject) => {
      const plain = this.socket;
      plain.removeAllListeners('data');
      const secure = tls.connect({ socket: plain, servername: this.options.host, ...this.options.tls }, () => resolve());
      secure.once('error', reject);
      this.socket = secure;
      this.buffer = '';
      this.attach();
      secure.setTimeout(this.options.timeoutMs, () => this.fail(new Error('SMTP connection timed out')));
    });
  }

  private attach() {
    this.socket.setEncoding('utf8');
    this.socket.on('data', (chunk: string) => {
      this.buffer += chunk;
      this.flush();
    });
    this.socket.on('error', (error) => this.fail(error));
    this.socket.on('close', () => this.fail(new Error('SMTP connection closed')));
  }

  private fail(error: Error) {
    this.failure ??= error;
    const waiting = this.waiting;
    this.waiting = undefined;
    waiting?.reject(error);
    this.socket?.destroy();
  }

  /** Delivers a complete (possibly multi-line) reply to whoever is waiting for one. */
  private flush() {
    if (!this.waiting) return;
    const lines = this.buffer.split('\r\n');
    for (let i = 0; i < lines.length - 1; i++) {
      if (/^\d{3} /.test(lines[i]) || /^\d{3}$/.test(lines[i])) {
        const reply = lines.slice(0, i + 1);
        this.buffer = lines.slice(i + 1).join('\r\n');
        const waiting = this.waiting;
        this.waiting = undefined;
        waiting.resolve({ code: Number(reply[i].slice(0, 3)), lines: reply.map((l) => l.slice(4)) });
        return;
      }
    }
  }

  private read(): Promise<Reply> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.waiting = { resolve, reject };
      this.flush();
    });
  }

  private async expect(codes: number | number[]): Promise<Reply> {
    const reply = await this.read();
    const allowed = Array.isArray(codes) ? codes : [codes];
    // The server's reply text is not included: it may echo addresses or credentials-related detail.
    if (!allowed.includes(reply.code)) throw new Error(`SMTP server replied ${reply.code}, expected ${allowed.join('/')}`);
    return reply;
  }

  private async command(line: string, codes: number | number[]): Promise<Reply> {
    this.socket.write(`${line}\r\n`);
    return this.expect(codes);
  }

  private async ehlo(): Promise<string[]> {
    const reply = await this.command(`EHLO ${this.options.clientName ?? 'orbin.local'}`, 250);
    return reply.lines.slice(1);
  }

  private async authenticate(features: string[]) {
    if (!this.encrypted) throw new Error('Refusing to send SMTP credentials over an unencrypted connection');
    const auth = features.find((f) => /^AUTH\b/i.test(f))?.toUpperCase() ?? '';
    const user = this.options.user ?? '';
    const pass = this.options.pass ?? '';
    if (/\bPLAIN\b/.test(auth) || !auth) {
      await this.command(`AUTH PLAIN ${Buffer.from(`\u0000${user}\u0000${pass}`).toString('base64')}`, 235);
    } else if (/\bLOGIN\b/.test(auth)) {
      await this.command('AUTH LOGIN', 334);
      await this.command(Buffer.from(user).toString('base64'), 334);
      await this.command(Buffer.from(pass).toString('base64'), 235);
    } else {
      throw new Error('SMTP server offers no supported AUTH mechanism (PLAIN or LOGIN)');
    }
  }
}

function assertHeaderSafe(value: string, what: string) {
  if (/[\r\n]/.test(value)) throw new Error(`Invalid email ${what}`);
}

/** The bare address of `Name <addr>` or `addr`. */
export function parseAddress(value: string): string {
  const address = (value.match(/<([^<>]+)>\s*$/)?.[1] ?? value).trim();
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address)) throw new Error('Invalid email address');
  return address;
}

function encodeHeader(value: string) {
  return /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value).toString('base64')}?=`;
}

/** RFC 5322 message, UTF-8 text body in base64 (so no line can start with a dot or exceed the line limit). */
export function buildMessage(from: string, message: MailMessage): string {
  const domain = parseAddress(from).split('@')[1];
  const body = Buffer.from(message.text)
    .toString('base64')
    .replace(/.{1,76}/g, '$&\r\n')
    .trimEnd();
  return [
    `From: ${from}`,
    `To: ${message.to}`,
    `Subject: ${encodeHeader(message.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomUUID()}@${domain}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    body,
  ].join('\r\n');
}
