import { Module } from '@nestjs/common';
import { IdempotencyService } from './idempotency/idempotency.service';
import { OutboxService } from './outbox/outbox.service';
@Module({ providers: [IdempotencyService, OutboxService], exports: [IdempotencyService, OutboxService] })
export class ReliabilityModule {}
