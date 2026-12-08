import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/client';
import { MAIL_EVENT, MailService } from '../infrastructure/mail/mail.service';
import { PrivacyExportWorker } from './privacy-export.worker';
import { ApprovalExecutionWorker } from './approval-execution.worker';

const BATCH = 20;
const MAX_ATTEMPTS = 10;
const LEASE_SECONDS = 60;
type Event = { id: string; tenant_id: string; event_type: string; payload: any; attempts: number; claim_owner: string };

/** Claim, process and acknowledge are separate phases. External calls never run in the claim transaction. */
@Injectable()
export class OutboxWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxWorker.name);
  private readonly owner = `${process.pid}:${randomUUID()}`;
  private timer?: NodeJS.Timeout;
  private running = false;
  private current?: Promise<unknown>;
  constructor(
    private readonly db: DatabaseService,
    private readonly config: ConfigService,
    private readonly mail: MailService,
    private readonly privacyExport: PrivacyExportWorker,
    private readonly approvalExecution: ApprovalExecutionWorker,
  ) {}
  onModuleInit() {
    if (this.config.get('JOBS_ENABLED') === false) return;
    this.timer = setInterval(() => void this.tick(), 1000);
    this.timer.unref();
  }
  private async tick() {
    if (this.running) return;
    this.running = true;
    this.current = this.process()
      .catch((e) => this.logger.error(`Outbox processing failed: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => {
        this.running = false;
      });
    await this.current;
  }
  async process(): Promise<number> {
    const events = await this.claim();
    for (const event of events) {
      try {
        await this.handle(event);
        await this.ack(event);
      } catch (error) {
        await this.fail(event, error);
      }
    }
    return events.length;
  }
  private async claim(): Promise<Event[]> {
    return this.db.system(() =>
      this.db.transaction(async (client) => {
        const r = await client.query<Event>(
          `with candidates as (select id from outbox_events where processed_at is null and attempts<$1 and available_at<=now() and (claim_expires_at is null or claim_expires_at<=now()) order by available_at,id limit $2 for update skip locked) update outbox_events e set claim_owner=$3,claim_expires_at=now()+make_interval(secs=>$4),attempts=e.attempts+1 from candidates c where e.id=c.id returning e.id,e.tenant_id,e.event_type,e.payload,e.attempts,e.claim_owner`,
          [MAX_ATTEMPTS, BATCH, this.owner, LEASE_SECONDS],
        );
        return r.rows;
      }),
    );
  }
  private async ack(event: Event) {
    await this.db.system(() =>
      this.db.transaction((client) =>
        client.query(
          'update outbox_events set processed_at=now(),claim_owner=null,claim_expires_at=null,last_error=null where id=$1 and processed_at is null and claim_owner=$2 and claim_expires_at>now()',
          [event.id, this.owner],
        ),
      ),
    );
  }
  private async fail(event: Event, error: unknown) {
    const message = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').slice(0, 500);
    const delay = Math.min(3600, 2 ** Math.min(event.attempts, 10));
    await this.db.system(() =>
      this.db.transaction((client) =>
        client.query(
          'update outbox_events set last_error=$3,available_at=now()+make_interval(secs=>$4),claim_owner=null,claim_expires_at=null where id=$1 and processed_at is null and claim_owner=$2',
          [event.id, this.owner, message, delay],
        ),
      ),
    );
    this.logger.warn(`Outbox event ${event.id} failed; retry scheduled: ${message}`);
  }
  private async handle(event: Event) {
    if (event.event_type === MAIL_EVENT) {
      await this.mail.deliver(event.payload);
      await this.db.system(() =>
        this.db.query(
          "update outbox_events set payload=jsonb_build_object('kind',payload->'kind','redacted',true) where id=$1 and claim_owner=$2",
          [event.id, this.owner],
        ),
      );
      return;
    }
    if (event.event_type === 'appointment.reminder.scheduled') {
      const reminderId = event.payload?.reminderId;
      if (!reminderId) return;
      await this.db.system(() =>
        this.db.transaction((client) =>
          client.query(
            `update appointment_reminders r set status=case when a.status in ('requested','confirmed') and a.starts_at>now() then 'sent' else 'cancelled' end from appointments a where r.id=$1 and r.tenant_id=$2 and a.id=r.appointment_id and r.status='scheduled'`,
            [reminderId, event.tenant_id],
          ),
        ),
      );
      return;
    }
    if (event.event_type === 'privacy.export.requested') await this.privacyExport.process(event.payload?.requestId);
    if (event.event_type === 'approval.decided' && event.payload?.status === 'approved')
      await this.approvalExecution.process(event.tenant_id, event.payload.approvalId);
  }
  async onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    await this.current?.catch(() => undefined);
  }
}
