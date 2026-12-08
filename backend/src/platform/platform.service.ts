import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/client';
import { optBool, optInt, optString } from '../common/validation';
import { parseGuardrails, parseStarterKit } from '../business-categories/category-profile';

/** Optional category-profile fields of a create/update body; undefined means "leave unchanged". */
function categoryProfile(b: any) {
  const questionnaireCode = optString(b, 'questionnaireCode', 64);
  return {
    questionnaireCode,
    aiGuardrails: b?.aiGuardrails === undefined ? undefined : parseGuardrails(b.aiGuardrails),
    aiInstructions: optString(b, 'aiInstructions', 2000),
    starterKit: b?.starterKit === undefined ? undefined : parseStarterKit(b.starterKit),
  };
}

function profileError(e: any): never {
  if (e?.code === '23503')
    throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'questionnaireCode is not a known questionnaire template' });
  throw e;
}

/** Cross-tenant platform operations. Callers are gated by PlatformGuard; queries run in the system RLS context. */
@Injectable()
export class PlatformService {
  constructor(private readonly db: DatabaseService) {}

  async metrics() {
    const started = performance.now();
    let database = 'ok';
    try {
      await this.db.ping();
    } catch {
      database = 'unavailable';
    }
    return {
      status: database === 'ok' ? 'ok' : 'degraded',
      uptimeSeconds: Math.floor(process.uptime()),
      nodeVersion: process.version,
      memory: process.memoryUsage(),
      database,
      databaseLatencyMs: Math.round((performance.now() - started) * 100) / 100,
      pool: this.db.poolStats(),
      timestamp: new Date().toISOString(),
    };
  }

  /** Business tenants only: the workspace(s) that host platform-operator accounts are excluded from business reporting. */
  private static readonly BUSINESS = `not exists (select 1 from memberships pm join roles pr on pr.id=pm.role_id where pm.tenant_id=t.id and pr.tier='platform')`;

  /** Owner dashboard: platform-wide KPIs, 30-day signup trend and breakdowns. */
  async overview() {
    const business = PlatformService.BUSINESS;
    const [totals, signups, categories, plans, recent] = await Promise.all([
      this.db.query(
        `with b as (select t.* from tenants t where ${business})
         select (select count(*)::int from b) tenants,
                (select count(*)::int from b where status='active') active_tenants,
                (select count(*)::int from b where status='suspended') suspended_tenants,
                (select count(*)::int from b where created_at>=now()-interval '30 days') new_tenants_30d,
                (select count(distinct m.user_id)::int from memberships m join b on b.id=m.tenant_id) users,
                (select count(*)::int from customers c join b on b.id=c.tenant_id) customers,
                (select count(*)::int from conversations c join b on b.id=c.tenant_id) conversations,
                (select count(*)::int from conversations c join b on b.id=c.tenant_id where c.created_at>=now()-interval '30 days') conversations_30d,
                (select count(*)::int from messages m join b on b.id=m.tenant_id where m.created_at>=now()-interval '30 days') messages_30d,
                (select count(*)::int from appointments a join b on b.id=a.tenant_id) appointments,
                (select count(*)::int from appointments a join b on b.id=a.tenant_id where a.created_at>=now()-interval '30 days') appointments_30d,
                (select count(*)::int from ai_employees e join b on b.id=e.tenant_id where e.status='active') active_ai_employees,
                (select count(*)::int from subscriptions s join b on b.id=s.tenant_id where s.status='active') paying_tenants,
                (select coalesce(sum(p.monthly_minor),0)::bigint from subscriptions s join b on b.id=s.tenant_id join plans p on p.id=s.plan_id where s.status='active') mrr_minor,
                (select coalesce(sum(i.amount_minor - coalesce(i.refund_amount_minor,0)),0)::bigint from invoices i join b on b.id=i.tenant_id) revenue_minor,
                (select coalesce(max(currency),'INR') from plans) currency`,
      ),
      this.db.query(
        `select to_char(g,'YYYY-MM-DD') as day,
                (select count(*)::int from tenants t where ${business} and t.created_at>=(g at time zone 'UTC') and t.created_at<((g + interval '1 day') at time zone 'UTC')) signups
           from generate_series(date_trunc('day', now() at time zone 'UTC') - interval '29 days', date_trunc('day', now() at time zone 'UTC'), interval '1 day') g
          order by g`,
      ),
      this.db.query(
        `select coalesce(c.label,'Uncategorised') label, count(*)::int count
           from tenants t left join business_categories c on c.id=t.business_category_id
          where ${business} group by 1 order by 2 desc, 1`,
      ),
      this.db.query(
        `select coalesce(p.name,'No plan') label, count(*)::int count
           from tenants t left join subscriptions s on s.tenant_id=t.id and s.status='active' left join plans p on p.id=s.plan_id
          where ${business} group by 1 order by 2 desc, 1`,
      ),
      this.db.query(`select t.id,t.name,t.status,t.created_at from tenants t where ${business} order by t.created_at desc limit 5`),
    ]);
    const row = totals.rows[0];
    return {
      ...row,
      mrr_minor: Number(row.mrr_minor),
      revenue_minor: Number(row.revenue_minor),
      signups: signups.rows,
      byCategory: categories.rows,
      byPlan: plans.rows,
      recentTenants: recent.rows,
    };
  }

  async tenants() {
    return (
      await this.db.query(
        `select t.id,t.name,t.slug,t.status,t.created_at,
                c.label as category,
                owner.email as owner_email,
                p.code as plan_code, p.name as plan_name, s.status as subscription_status,
                (select count(*)::int from memberships m where m.tenant_id=t.id) users,
                (select count(*)::int from customers x where x.tenant_id=t.id) customers,
                (select count(*)::int from conversations x where x.tenant_id=t.id) conversations,
                (select count(*)::int from appointments x where x.tenant_id=t.id) appointments,
                (select max(x.created_at) from messages x where x.tenant_id=t.id) last_activity_at
           from tenants t
           left join business_categories c on c.id=t.business_category_id
           left join subscriptions s on s.tenant_id=t.id
           left join plans p on p.id=s.plan_id
           left join lateral (
             select u.email from memberships m join users u on u.id=m.user_id join roles r on r.id=m.role_id
              where m.tenant_id=t.id and r.code in ('admin','business_owner') order by m.created_at limit 1
           ) owner on true
          where ${PlatformService.BUSINESS}
          order by t.created_at desc limit 500`,
      )
    ).rows;
  }

  /** One business: profile, owner, plan, usage and recent activity. */
  async tenant(id: string) {
    const base = await this.db.query(
      `select t.id,t.name,t.slug,t.status,t.created_at,t.updated_at, c.label as category, c.code as category_code,
              l.address, l.timezone, o.status as onboarding_status,
              p.code as plan_code, p.name as plan_name, p.monthly_minor, p.currency, s.status as subscription_status, s.renews_at
         from tenants t
         left join business_categories c on c.id=t.business_category_id
         left join lateral (select address,timezone from business_locations where tenant_id=t.id order by created_at limit 1) l on true
         left join onboarding_records o on o.tenant_id=t.id
         left join subscriptions s on s.tenant_id=t.id
         left join plans p on p.id=s.plan_id
        where t.id=$1`,
      [id],
    );
    if (!base.rowCount) throw new NotFoundException('Tenant not found');
    const [members, employees, counts, audit, invoices] = await Promise.all([
      this.db.query(
        `select u.id,u.email,u.display_name,u.phone,u.email_verified_at,u.status,r.code as role,m.created_at as joined_at
           from memberships m join users u on u.id=m.user_id join roles r on r.id=m.role_id
          where m.tenant_id=$1 order by m.created_at`,
        [id],
      ),
      this.db.query('select id,name,type,status,public_chat_enabled,created_at from ai_employees where tenant_id=$1 order by created_at', [
        id,
      ]),
      this.usage(id),
      this.db.query(
        'select id,actor_id,action,entity_type,entity_id,metadata,created_at from audit_logs where tenant_id=$1 order by created_at desc limit 15',
        [id],
      ),
      this.db.query(
        'select id,amount_minor,currency,status,created_at,refund_amount_minor from invoices where tenant_id=$1 order by created_at desc limit 10',
        [id],
      ),
    ]);
    return {
      ...base.rows[0],
      members: members.rows,
      aiEmployees: employees.rows,
      usage: counts,
      recentAudit: audit.rows,
      invoices: invoices.rows,
    };
  }

  async auditLogs(limitInput?: string) {
    const limit = limitInput === undefined || limitInput === '' ? 100 : Number(limitInput);
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new BadRequestException('limit must be an integer between 1 and 500');
    return (
      await this.db.query(
        `select l.id,l.actor_id,u.email as actor_email,l.action,l.entity_type,l.entity_id,l.metadata,l.created_at,
                case when l.entity_type='tenant' then t.name end as entity_name
           from platform_audit_logs l
           left join users u on u.id=l.actor_id
           left join tenants t on l.entity_type='tenant' and t.id=l.entity_id
          order by l.created_at desc limit $1`,
        [limit],
      )
    ).rows;
  }

  async categories() {
    return (await this.db.query('select * from business_categories order by sort_order,label')).rows;
  }

  async createCategory(b: any, actorId: string) {
    const code = String(b?.code ?? '')
      .trim()
      .toLowerCase();
    const label = optString(b, 'label', 120);
    if (!/^[a-z][a-z0-9_]{1,63}$/.test(code) || !label) throw new BadRequestException('Valid category code and label are required');
    const p = categoryProfile(b);
    try {
      return await this.db.transaction(async (client) => {
        const r = await client.query(
          `insert into business_categories(code,label,description,active,sort_order,questionnaire_code,ai_guardrails,ai_instructions,starter_kit)
           values($1,$2,$3,coalesce($4,true),coalesce($5,0),$6,coalesce($7,'{}'::text[]),$8,coalesce($9,'{}'::jsonb)) returning *`,
          [
            code,
            label,
            optString(b, 'description', 500) ?? null,
            optBool(b, 'active') ?? null,
            optInt(b, 'sortOrder', 0, 10000) ?? null,
            p.questionnaireCode ?? null,
            p.aiGuardrails ?? null,
            p.aiInstructions ?? null,
            p.starterKit ? JSON.stringify(p.starterKit) : null,
          ],
        );
        await client.query(
          "insert into platform_audit_logs(actor_id,action,entity_type,entity_id,metadata) values($1,'platform.category.create','business_category',$2,$3)",
          [actorId, r.rows[0].id, JSON.stringify({ code })],
        );
        return r.rows[0];
      });
    } catch (e: any) {
      if (e?.code === '23505') throw new ConflictException('Category code already exists');
      profileError(e);
    }
  }

  async updateCategory(id: string, b: any, actorId: string) {
    const label = optString(b, 'label', 120);
    if (label === null) throw new BadRequestException('label cannot be empty');
    const p = categoryProfile(b);
    return this.db.transaction(async (client) => {
      const r = await client
        .query(
          `update business_categories set label=coalesce($2,label),description=coalesce($3,description),active=coalesce($4,active),sort_order=coalesce($5,sort_order),
                  questionnaire_code=case when $6::boolean then $7 else questionnaire_code end,
                  ai_guardrails=coalesce($8,ai_guardrails),
                  ai_instructions=case when $9::boolean then $10 else ai_instructions end,
                  starter_kit=coalesce($11,starter_kit),updated_at=now()
            where id=$1 returning *`,
          [
            id,
            label ?? null,
            optString(b, 'description', 500) ?? null,
            optBool(b, 'active') ?? null,
            optInt(b, 'sortOrder', 0, 10000) ?? null,
            p.questionnaireCode !== undefined,
            p.questionnaireCode ?? null,
            p.aiGuardrails ?? null,
            p.aiInstructions !== undefined,
            p.aiInstructions ?? null,
            p.starterKit ? JSON.stringify(p.starterKit) : null,
          ],
        )
        .catch(profileError);
      if (!r.rowCount) throw new NotFoundException('Category not found');
      await client.query(
        "insert into platform_audit_logs(actor_id,action,entity_type,entity_id,metadata) values($1,'platform.category.update','business_category',$2,$3)",
        [
          actorId,
          id,
          JSON.stringify({
            label,
            active: b?.active,
            sortOrder: b?.sortOrder,
            questionnaireCode: p.questionnaireCode,
            aiGuardrails: p.aiGuardrails,
            aiInstructions: p.aiInstructions === undefined ? undefined : 'changed',
            starterKit: p.starterKit
              ? { services: p.starterKit.services.length, faqs: p.starterKit.faqs.length, policies: p.starterKit.policies.length }
              : undefined,
          }),
        ],
      );
      return r.rows[0];
    });
  }

  /** Moves a business to another category. Its questionnaire, AI guardrails and starter suggestions follow the new one. */
  async changeCategory(id: string, b: any, actorId: string) {
    const code = optString(b, 'categoryCode', 64);
    if (!code) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'categoryCode is required' });
    return this.db.transaction(async (client) => {
      const category = (await client.query('select id,code,label from business_categories where code=$1', [code])).rows[0];
      if (!category) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Unknown business category' });
      const before = (
        await client.query(
          'select bc.code from tenants t left join business_categories bc on bc.id=t.business_category_id where t.id=$1 for update of t',
          [id],
        )
      ).rows[0];
      if (!before) throw new NotFoundException('Tenant not found');
      await client.query('update tenants set business_category_id=$2,updated_at=now() where id=$1', [id, category.id]);
      const metadata = JSON.stringify({ from: before.code ?? null, to: category.code });
      await client.query(
        "insert into audit_logs(tenant_id,actor_id,action,entity_type,entity_id,metadata) values($1,$2,'platform.tenant.category','tenant',$1,$3)",
        [id, actorId, metadata],
      );
      await client.query(
        "insert into platform_audit_logs(actor_id,action,entity_type,entity_id,metadata) values($1,'platform.tenant.category','tenant',$2,$3)",
        [actorId, id, metadata],
      );
      return { id, categoryCode: category.code, categoryLabel: category.label };
    });
  }

  async state(id: string, status: 'active' | 'suspended', actorId: string) {
    return this.db.transaction(async (client) => {
      const r = await client.query('update tenants set status=$1,updated_at=now() where id=$2 returning id,name,status', [status, id]);
      if (!r.rowCount) throw new NotFoundException('Tenant not found');
      const action = `platform.tenant.${status === 'active' ? 'reactivate' : 'suspend'}`;
      await client.query(
        "insert into audit_logs(tenant_id,actor_id,action,entity_type,entity_id,metadata) values($1,$2,$3,'tenant',$1,$4)",
        [id, actorId, action, JSON.stringify({ status })],
      );
      await client.query("insert into platform_audit_logs(actor_id,action,entity_type,entity_id,metadata) values($1,$2,'tenant',$3,$4)", [
        actorId,
        action,
        id,
        JSON.stringify({ status }),
      ]);
      return r.rows[0];
    });
  }

  async usage(id: string) {
    const r = await this.db.query(
      `select (select count(*)::int from memberships where tenant_id=$1) users,
              (select count(*)::int from conversations where tenant_id=$1) conversations,
              (select count(*)::int from appointments where tenant_id=$1) appointments,
              (select count(*)::int from customers where tenant_id=$1) customers,
              (select count(*)::int from leads where tenant_id=$1) leads,
              (select count(*)::int from messages where tenant_id=$1) messages,
              (select count(*)::int from knowledge_sources where tenant_id=$1 and status<>'archived') knowledge_sources,
              (select coalesce(sum(quantity),0)::int from usage_events where tenant_id=$1) usage
         where exists (select 1 from tenants where id=$1)`,
      [id],
    );
    if (!r.rowCount) throw new NotFoundException('Tenant not found');
    return r.rows[0];
  }
}
