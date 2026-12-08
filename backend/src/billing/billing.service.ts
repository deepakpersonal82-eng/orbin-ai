import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/client';

/** Fake billing: plans, subscriptions and invoices are recorded, but no payment provider is called. */
@Injectable()
export class BillingService {
  constructor(private readonly db: DatabaseService) {}

  async plans() {
    return (await this.db.query('select code,name,monthly_minor,currency from plans where active=true order by monthly_minor')).rows;
  }

  async subscription(t: string) {
    const r = await this.db.query(
      'select s.*,p.code plan_code,p.name plan_name,p.monthly_minor,p.currency from subscriptions s join plans p on p.id=s.plan_id where s.tenant_id=$1',
      [t],
    );
    return r.rows[0] ?? null;
  }

  /** Usage against plan limits for the current period (calendar month, UTC), matching reserve_usage(). */
  async limits(t: string) {
    return (
      await this.db.query(
        `with usage as (
           select pl.metric,pl.limit_value,
                  -- ai_employees is a standing count of records, not a monthly usage event.
                  case when pl.metric='ai_employees'
                       then (select count(*) from ai_employees e where e.tenant_id=s.tenant_id)
                       else coalesce(sum(ue.quantity),0) end::int used
             from subscriptions s join plan_limits pl on pl.plan_id=s.plan_id
             left join usage_events ue on ue.tenant_id=s.tenant_id and pl.metric<>'ai_employees'
                  and ue.event_type=case when pl.metric='ai_test_runs' then 'ai_test_run' else pl.metric end
                  and ue.created_at>=date_trunc('month',now(),'UTC')
            where s.tenant_id=$1 group by s.tenant_id,pl.metric,pl.limit_value
         )
         select metric,limit_value,used,greatest(limit_value-used,0)::int remaining,date_trunc('month',now(),'UTC') period_start
           from usage order by case when metric='ai_test_runs' then 0 else 1 end, metric`,
        [t],
      )
    ).rows;
  }

  async usage(t: string) {
    return (
      await this.db.query(
        'select event_type,sum(quantity)::int quantity,count(*)::int events,max(created_at) last_event_at from usage_events where tenant_id=$1 group by event_type order by event_type',
        [t],
      )
    ).rows;
  }

  async change(t: string, code: unknown) {
    if (typeof code !== 'string' || !code.trim()) throw new BadRequestException('planCode is required');
    await this.db.transaction(async (client) => {
      const p = await client.query('select * from plans where code=$1 and active=true', [code.trim()]);
      if (!p.rowCount) throw new ConflictException('Plan unavailable');
      const plan = p.rows[0];
      const current = await client.query('select plan_id,status from subscriptions where tenant_id=$1 for update', [t]);
      if (current.rows[0]?.plan_id === plan.id && current.rows[0]?.status === 'active')
        throw new ConflictException('Tenant is already on this plan');
      await client.query(
        "insert into subscriptions(tenant_id,plan_id,status,renews_at) values($1,$2,'active',now()+interval '30 days') on conflict(tenant_id) do update set plan_id=excluded.plan_id,status='active',renews_at=excluded.renews_at",
        [t, plan.id],
      );
      await client.query('insert into invoices(tenant_id,plan_id,amount_minor,currency) values($1,$2,$3,$4)', [
        t,
        plan.id,
        plan.monthly_minor,
        plan.currency,
      ]);
    });
    return { ...(await this.subscription(t)), simulated: true };
  }

  async invoices(t: string) {
    return (await this.db.query('select * from invoices where tenant_id=$1 order by created_at desc', [t])).rows;
  }

  async refund(t: string, id: string) {
    const r = await this.db.query(
      "update invoices set status='refunded',refunded_at=now(),refund_amount_minor=amount_minor where id=$1 and tenant_id=$2 and status<>'refunded' returning *",
      [id, t],
    );
    if (!r.rowCount) {
      const exists = await this.db.query('select id from invoices where id=$1 and tenant_id=$2', [id, t]);
      if (!exists.rowCount) throw new NotFoundException('Invoice not found');
      throw new ConflictException('Invoice already refunded');
    }
    return { ...r.rows[0], simulated: true };
  }
}
