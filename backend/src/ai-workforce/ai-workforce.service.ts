import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/client';
import { optString } from '../common/validation';
import { AI_TOOL_NAMES } from '../ai-engine/tool-names';

const KNOWN_TOOLS: readonly string[] = AI_TOOL_NAMES;
const REQUIRED_FIELDS = ['persona', 'tone', 'response_style', 'languages', 'welcome_message', 'instructions'];

@Injectable()
export class AiWorkforceService {
  constructor(private readonly db: DatabaseService) {}

  async list(tenantId: string) {
    return (await this.db.query('select * from ai_employees where tenant_id=$1 order by created_at', [tenantId])).rows;
  }

  async create(tenantId: string, body: any) {
    const type = optString(body, 'type', 64) ?? 'receptionist';
    const name = optString(body, 'name', 120) ?? 'Orbin Receptionist';
    return this.db.transaction(async (client) => {
      await client.query('select tenant_id from subscriptions where tenant_id=$1 for update', [tenantId]);
      const limit = (
        await client.query(
          "select coalesce((select pl.limit_value from subscriptions s join plan_limits pl on pl.plan_id=s.plan_id where s.tenant_id=$1 and pl.metric='ai_employees'),(select min(limit_value) from plan_limits where metric='ai_employees')) limit_value",
          [tenantId],
        )
      ).rows[0]?.limit_value;
      const count = Number(
        (await client.query('select count(*)::int count from ai_employees where tenant_id=$1', [tenantId])).rows[0].count,
      );
      if (limit !== null && limit !== undefined && count >= Number(limit))
        throw new ConflictException({
          code: 'AI_EMPLOYEE_LIMIT_EXCEEDED',
          message: 'AI employee plan limit reached',
          limit: Number(limit),
        });
      const available = await client.query('select code from ai_employee_types where code=$1 and enabled=true', [type]);
      if (!available.rowCount)
        throw new ConflictException({ code: 'AI_EMPLOYEE_TYPE_UNAVAILABLE', message: 'AI employee type unavailable' });
      const employee = (
        await client.query(
          'insert into ai_employees(tenant_id,name,type,public_chat_enabled) values($1,$2,$3,not exists(select 1 from ai_employees where tenant_id=$1 and public_chat_enabled)) returning *',
          [tenantId, name, type],
        )
      ).rows[0];
      await client.query('insert into ai_employee_versions(employee_id,version) values($1,1)', [employee.id]);
      return employee;
    });
  }

  async detail(tenantId: string, id: string) {
    const result = await this.db.query(
      `select e.*,v.version active_version,v.persona,v.tone,v.response_style,v.languages,v.welcome_message,v.instructions,v.escalation_rules,v.allowed_tools,
              (select max(version) from ai_employee_versions where employee_id=e.id) latest_version
         from ai_employees e left join ai_employee_versions v on v.id=e.active_version_id
        where e.tenant_id=$1 and e.id=$2`,
      [tenantId, id],
    );
    if (!result.rowCount) throw new NotFoundException('AI employee not found');
    return result.rows[0];
  }

  /** Latest configuration version; employees created at registration have none yet (treated as unconfigured). */
  private async latestVersion(tenantId: string, id: string): Promise<Record<string, any>> {
    await this.detail(tenantId, id);
    const r = await this.db.query(
      'select v.* from ai_employee_versions v join ai_employees e on e.id=v.employee_id where e.tenant_id=$1 and e.id=$2 order by v.version desc limit 1',
      [tenantId, id],
    );
    return r.rows[0] ?? {};
  }

  /** Saves configuration as a new draft version built on top of the latest version (not only the published one). */
  async config(tenantId: string, id: string, body: any) {
    const languages = body?.languages;
    if (
      languages !== undefined &&
      (!Array.isArray(languages) ||
        !languages.length ||
        languages.some((l: unknown) => typeof l !== 'string' || !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(l)))
    )
      throw new BadRequestException('languages must be a non-empty array of language codes');
    const tools = body?.allowedTools;
    if (tools !== undefined && (!Array.isArray(tools) || tools.some((t: unknown) => typeof t !== 'string' || !KNOWN_TOOLS.includes(t))))
      throw new BadRequestException(`allowedTools may contain only: ${KNOWN_TOOLS.join(', ')}`);
    const escalation = body?.escalationRules;
    if (escalation !== undefined && (typeof escalation !== 'object' || escalation === null || Array.isArray(escalation)))
      throw new BadRequestException('escalationRules must be an object');
    const fields = {
      persona: optString(body, 'persona', 2000),
      tone: optString(body, 'tone', 200),
      response_style: optString(body, 'responseStyle', 200),
      welcome_message: optString(body, 'welcomeMessage', 1000),
      instructions: optString(body, 'instructions', 10000),
    };
    await this.detail(tenantId, id);
    const saved = await this.db.transaction(async (client) => {
      // Lock the employee so concurrent saves get distinct version numbers.
      await client.query('select id from ai_employees where id=$1 and tenant_id=$2 for update', [id, tenantId]);
      const base =
        (await client.query('select * from ai_employee_versions where employee_id=$1 order by version desc limit 1', [id])).rows[0] ?? {};
      const pick = (key: keyof typeof fields) => (fields[key] === undefined ? (base[key] ?? null) : fields[key]);
      return (
        await client.query(
          'insert into ai_employee_versions(employee_id,version,persona,tone,response_style,languages,welcome_message,instructions,escalation_rules,allowed_tools) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *',
          [
            id,
            (base.version ?? 0) + 1,
            pick('persona'),
            pick('tone'),
            pick('response_style'),
            languages ?? base.languages ?? ['en'],
            pick('welcome_message'),
            pick('instructions'),
            JSON.stringify(escalation ?? base.escalation_rules ?? {}),
            tools ?? base.allowed_tools ?? [],
          ],
        )
      ).rows[0];
    });
    await this.db.query('select refresh_onboarding_status($1)', [tenantId]);
    return saved;
  }

  async progress(tenantId: string, id: string) {
    const version = await this.latestVersion(tenantId, id);
    const missingFields = REQUIRED_FIELDS.filter((key) => !version[key] || (Array.isArray(version[key]) && !version[key].length));
    const dependencies =
      (
        await this.db.query(
          "select exists(select 1 from business_hours where tenant_id=$1) hours, exists(select 1 from knowledge_sources where tenant_id=$1 and status='approved') knowledge",
          [tenantId],
        )
      ).rows[0] ?? {};
    const missingDependencies = [
      !dependencies.hours ? 'business_hours' : null,
      !dependencies.knowledge ? 'approved_knowledge' : null,
    ].filter((x): x is string => Boolean(x));
    const total = REQUIRED_FIELDS.length;
    const completed = total - missingFields.length;
    return {
      totalSteps: total,
      completedSteps: completed,
      percentage: Math.round((completed * 100) / total),
      missingFields: [...missingFields, ...missingDependencies],
      canTest: !missingFields.length,
      canActivate: !missingFields.length && !missingDependencies.length,
    };
  }

  async publish(tenantId: string, id: string) {
    await this.detail(tenantId, id);
    const progress = await this.progress(tenantId, id);
    if (!progress.canTest)
      throw new ConflictException({
        code: 'AI_CONFIGURATION_INCOMPLETE',
        message: 'AI employee configuration is incomplete',
        missingFields: progress.missingFields,
      });
    await this.db.transaction(async (client) => {
      const version = (await client.query('select id from ai_employee_versions where employee_id=$1 order by version desc limit 1', [id]))
        .rows[0];
      await client.query("update ai_employee_versions set status='archived' where employee_id=$1 and status='published' and id<>$2", [
        id,
        version.id,
      ]);
      await client.query("update ai_employee_versions set status='published',published_at=now() where id=$1", [version.id]);
      // Publishing a new version keeps an active/paused employee in its current state.
      await client.query(
        "update ai_employees set active_version_id=$1,status=case when status in ('active','paused') then status else 'ready_for_testing' end where id=$2 and tenant_id=$3",
        [version.id, id, tenantId],
      );
      await client.query('select refresh_onboarding_status($1)', [tenantId]);
    });
    return this.detail(tenantId, id);
  }

  async activate(tenantId: string, id: string) {
    const employee = await this.detail(tenantId, id);
    const progress = await this.progress(tenantId, id);
    if (!progress.canActivate || !employee.active_version_id) {
      throw new ConflictException({
        code: 'AI_CONFIGURATION_INCOMPLETE',
        message: 'AI employee is not ready to activate',
        missingFields: [...progress.missingFields, ...(!employee.active_version_id ? ['published_version'] : [])],
      });
    }
    const result = (
      await this.db.query(
        "update ai_employees set status='active' where tenant_id=$1 and id=$2 and active_version_id is not null returning *",
        [tenantId, id],
      )
    ).rows[0];
    await this.db.query('select refresh_onboarding_status($1)', [tenantId]);
    return result;
  }

  async pause(tenantId: string, id: string) {
    await this.detail(tenantId, id);
    const r = await this.db.query("update ai_employees set status='paused' where id=$1 and tenant_id=$2 and status='active' returning *", [
      id,
      tenantId,
    ]);
    if (!r.rowCount) throw new ConflictException('Only an active AI employee can be paused');
    return r.rows[0];
  }

  /** Resuming re-runs the activation checks so a paused employee cannot skip them. */
  async resume(tenantId: string, id: string) {
    const employee = await this.detail(tenantId, id);
    if (employee.status !== 'paused') throw new ConflictException('Only a paused AI employee can be resumed');
    return this.activate(tenantId, id);
  }

  async routing(tenantId: string, id: string, body: any) {
    if (typeof body?.publicChat !== 'boolean') throw new BadRequestException('publicChat must be a boolean');
    return this.db.transaction(async (client) => {
      const employee = (await client.query('select id,status from ai_employees where tenant_id=$1 and id=$2 for update', [tenantId, id]))
        .rows[0];
      if (!employee) throw new NotFoundException('AI employee not found');
      if (body.publicChat && employee.status !== 'active')
        throw new ConflictException('Only an active AI employee can receive public chat');
      if (body.publicChat)
        await client.query('update ai_employees set public_chat_enabled=false where tenant_id=$1 and id<>$2', [tenantId, id]);
      return (
        await client.query('update ai_employees set public_chat_enabled=$3 where tenant_id=$1 and id=$2 returning *', [
          tenantId,
          id,
          body.publicChat,
        ])
      ).rows[0];
    });
  }
}
