import { Injectable } from '@nestjs/common';

/** Writes an outbox event inside the caller's transaction (pass the transaction's client), for OutboxWorker to deliver. */
@Injectable()
export class OutboxService {
  async enqueue(client: any, tenantId: string, type: string, payload: unknown) {
    await client.query('insert into outbox_events(tenant_id,event_type,payload) values($1,$2,$3)', [
      tenantId,
      type,
      JSON.stringify(payload),
    ]);
  }
}
