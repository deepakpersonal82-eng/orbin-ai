import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/client';
import { isUuid } from '../common/validation';
import { DEFAULT_QUESTIONNAIRE } from '../business-categories/category-profile';
import { QUESTION_MAPPING_OPTIONS, QUESTION_TYPE_OPTIONS } from '../meta/options';

type Question = { key: string; required?: boolean; when?: { key: string; equals?: unknown; in?: unknown[] }; mapping?: { target: string } };
type Section = { key?: string; repeatable?: boolean; maxItems?: number; questions?: Question[] };
const QUESTION_KEY = /^[a-zA-Z][a-zA-Z0-9_.-]{0,99}$/;
const MAPPING_TARGETS = new Set(QUESTION_MAPPING_OPTIONS.map((o) => o.value));
const QUESTION_TYPES = new Set(QUESTION_TYPE_OPTIONS.map((o) => o.value));

function isAnswered(value: unknown) {
  return value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && !value.length);
}

function visible(question: Question, answers: Record<string, unknown>) {
  if (!question.when) return true;
  const value = answers[question.when.key];
  if (Object.prototype.hasOwnProperty.call(question.when, 'equals')) return value === question.when.equals;
  return Array.isArray(question.when.in) && question.when.in.some((candidate) => candidate === value);
}

@Injectable()
export class QuestionnairesService {
  constructor(private readonly db: DatabaseService) {}

  /** The tenant's setup questionnaire: its category's template when that has a published version, else the default. */
  async root(tenant: string) {
    const own = (
      await this.db.query(
        `select bc.questionnaire_code code from tenants t join business_categories bc on bc.id=t.business_category_id
          where t.id=$1 and bc.questionnaire_code is not null
            and exists (select 1 from questionnaire_templates q join questionnaire_versions v on v.template_id=q.id
                         where q.code=bc.questionnaire_code and q.active and v.status='published')`,
        [tenant],
      )
    ).rows[0]?.code as string | undefined;
    const v = await this.current(own ?? DEFAULT_QUESTIONNAIRE);
    return {
      ...v,
      progress: await this.progress(tenant, v.version_id),
      answers:
        (
          await this.db.query('select answers,revision,status from questionnaire_answers where tenant_id=$1 and version_id=$2', [
            tenant,
            v.version_id,
          ])
        ).rows[0] ?? null,
    };
  }

  async templates() {
    return (
      await this.db.query(
        `select q.*,
                (select max(v.version) from questionnaire_versions v where v.template_id=q.id and v.status='published') published_version,
                coalesce((select array_agg(bc.code order by bc.sort_order) from business_categories bc where bc.questionnaire_code=q.code), '{}') category_codes
           from questionnaire_templates q where q.active=true order by q.name`,
      )
    ).rows;
  }

  /** Platform only: a new, empty template (give it a first version, then publish it). */
  async createTemplate(b: any) {
    const code = String(b?.code ?? '')
      .trim()
      .toLowerCase();
    const name = String(b?.name ?? '').trim();
    if (!/^[a-z][a-z0-9_]{1,63}$/.test(code))
      throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'code must be a lower-case identifier' });
    if (!name || name.length > 160)
      throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'name is required (at most 160 characters)' });
    try {
      return (await this.db.query('insert into questionnaire_templates(code,name) values($1,$2) returning *', [code, name])).rows[0];
    } catch (e: any) {
      if (e?.code === '23505') throw new ConflictException('A questionnaire with this code already exists');
      throw e;
    }
  }

  /** Platform only: a template with all its versions (newest first) and the sections of each. */
  async template(code: string) {
    const t = (await this.db.query('select * from questionnaire_templates where code=$1', [code])).rows[0];
    if (!t) throw new NotFoundException('Questionnaire template not found');
    const versions = (
      await this.db.query(
        'select id,version,status,sections,created_at,published_at from questionnaire_versions where template_id=$1 order by version desc',
        [t.id],
      )
    ).rows;
    return { ...t, versions };
  }

  async current(code: string) {
    const r = await this.db.query(
      "select t.code,t.name,v.id version_id,v.version,v.status,v.sections,v.published_at from questionnaire_templates t join questionnaire_versions v on v.template_id=t.id where t.code=$1 and t.active and v.status='published' order by v.version desc limit 1",
      [code],
    );
    if (!r.rowCount) throw new NotFoundException('Published questionnaire not found');
    return r.rows[0];
  }

  /** Platform only: create a draft version of a template. */
  async createVersion(code: string, sections: unknown) {
    this.validateSections(sections);
    return this.db.transaction(async (client) => {
      const t = await client.query('select id from questionnaire_templates where code=$1 for update', [code]);
      if (!t.rowCount) throw new NotFoundException('Questionnaire template not found');
      const v = await client.query('select coalesce(max(version),0)+1 version from questionnaire_versions where template_id=$1', [
        t.rows[0].id,
      ]);
      return (
        await client.query('insert into questionnaire_versions(template_id,version,sections) values($1,$2,$3) returning *', [
          t.rows[0].id,
          v.rows[0].version,
          JSON.stringify(sections),
        ])
      ).rows[0];
    });
  }

  /** Platform only: publish a draft version and archive the previously published one. */
  async publish(versionId: string) {
    if (!isUuid(versionId)) throw new BadRequestException('Invalid version id');
    return this.db.transaction(async (client) => {
      const r = await client.query(
        "update questionnaire_versions set status='published',published_at=now() where id=$1 and status='draft' returning *",
        [versionId],
      );
      if (!r.rowCount) throw new ConflictException('Only a draft questionnaire version can be published');
      await client.query("update questionnaire_versions set status='archived' where template_id=$1 and id<>$2 and status='published'", [
        r.rows[0].template_id,
        versionId,
      ]);
      return r.rows[0];
    });
  }

  private validateSections(sections: unknown): asserts sections is Section[] {
    if (!Array.isArray(sections) || !sections.length) throw new BadRequestException('sections must be a non-empty array');
    const keys = new Set<string>();
    sections.forEach((section: any, i) => {
      if (typeof section !== 'object' || section === null || !Array.isArray(section.questions))
        throw new BadRequestException(`sections[${i}].questions must be an array`);
      if (section.repeatable && (typeof section.key !== 'string' || !QUESTION_KEY.test(section.key)))
        throw new BadRequestException(`sections[${i}].key is required for repeatable sections`);
      if (section.maxItems !== undefined && (!Number.isInteger(section.maxItems) || section.maxItems < 1 || section.maxItems > 100))
        throw new BadRequestException(`sections[${i}].maxItems must be between 1 and 100`);
      section.questions.forEach((q: any, j: number) => {
        if (typeof q?.key !== 'string' || !QUESTION_KEY.test(q.key))
          throw new BadRequestException(`sections[${i}].questions[${j}].key is invalid`);
        if (keys.has(q.key)) throw new BadRequestException(`Question key ${q.key} is duplicated`);
        if (q.type !== undefined && !QUESTION_TYPES.has(q.type))
          throw new BadRequestException(`sections[${i}].questions[${j}].type must be one of ${[...QUESTION_TYPES].join(', ')}`);
        if (q.label !== undefined && (typeof q.label !== 'string' || q.label.length > 300))
          throw new BadRequestException(`sections[${i}].questions[${j}].label must be a string of at most 300 characters`);
        if (q.options !== undefined && (!Array.isArray(q.options) || q.options.length > 100))
          throw new BadRequestException(`sections[${i}].questions[${j}].options must be an array of at most 100 items`);
        if (q.type === 'select' && !q.options?.length)
          throw new BadRequestException(`sections[${i}].questions[${j}] is a select and needs options`);
        if (q.when !== undefined) {
          if (
            !q.when ||
            typeof q.when !== 'object' ||
            !QUESTION_KEY.test(q.when.key) ||
            (!Object.prototype.hasOwnProperty.call(q.when, 'equals') && !Array.isArray(q.when.in))
          )
            throw new BadRequestException(`sections[${i}].questions[${j}].when is invalid`);
        }
        if (q.mapping !== undefined && (!q.mapping || typeof q.mapping.target !== 'string' || !MAPPING_TARGETS.has(q.mapping.target)))
          throw new BadRequestException(`sections[${i}].questions[${j}].mapping is invalid`);
        keys.add(q.key);
      });
    });
  }

  private async publishedVersion(versionId: string) {
    if (!isUuid(versionId)) throw new BadRequestException('Invalid version id');
    const v = await this.db.query("select id,sections from questionnaire_versions where id=$1 and status='published'", [versionId]);
    if (!v.rowCount) throw new NotFoundException('Published questionnaire version not found');
    return v.rows[0];
  }

  async progress(tenant: string, versionId: string) {
    const version = await this.publishedVersion(versionId);
    const a = await this.db.query('select answers,revision,status from questionnaire_answers where tenant_id=$1 and version_id=$2', [
      tenant,
      versionId,
    ]);
    const answers = a.rows[0]?.answers ?? {};
    const sections: Section[] = version.sections ?? [];
    const required: string[] = [];
    const missing: string[] = [];
    let totalQuestions = 0;
    for (const section of sections) {
      const rows = section.repeatable
        ? Array.isArray(answers[section.key ?? ''])
          ? (answers[section.key ?? ''] as unknown[])
          : []
        : [answers];
      if (section.repeatable && rows.length > (section.maxItems ?? 100))
        throw new BadRequestException(`Too many rows for section ${section.key}`);
      for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
        const row = section.repeatable ? (rows[rowIndex] as Record<string, unknown>) : answers;
        if (!row || typeof row !== 'object' || Array.isArray(row)) throw new BadRequestException(`Invalid rows for section ${section.key}`);
        for (const question of section.questions ?? []) {
          if (!visible(question, row)) continue;
          totalQuestions++;
          if (question.required) {
            const key = section.repeatable ? `${section.key}[${rowIndex}].${question.key}` : question.key;
            required.push(key);
            if (!isAnswered(row[question.key])) missing.push(key);
          }
        }
      }
      if (section.repeatable && !rows.length && (section.questions ?? []).some((q) => q.required)) {
        for (const question of section.questions ?? []) if (question.required) missing.push(`${section.key}[]${question.key}`);
      }
    }
    const completed = required.length - missing.length;
    return {
      totalQuestions,
      requiredQuestions: required.length,
      completedRequired: completed,
      percentage: required.length ? Math.round((completed * 100) / required.length) : 100,
      missing,
      revision: a.rows[0]?.revision ?? 0,
      status: a.rows[0]?.status ?? 'draft',
    };
  }

  async answers(tenant: string, versionId: string) {
    await this.publishedVersion(versionId);
    const r = await this.db.query('select * from questionnaire_answers where tenant_id=$1 and version_id=$2', [tenant, versionId]);
    return r.rows[0] ?? { tenant_id: tenant, version_id: versionId, answers: {}, revision: 0, status: 'draft' };
  }

  /** Autosave with optimistic concurrency: `revision` must equal the stored revision (0 for the first save). */
  async save(tenant: string, versionId: string, answers: unknown, revision: number) {
    if (typeof answers !== 'object' || answers === null || Array.isArray(answers))
      throw new BadRequestException('answers must be an object');
    const badKey = Object.keys(answers).find((k) => !QUESTION_KEY.test(k));
    if (badKey !== undefined) throw new BadRequestException(`Invalid question key: ${badKey.slice(0, 100)}`);
    if (!Number.isInteger(revision) || revision < 0) throw new BadRequestException('revision must be a non-negative integer');
    await this.publishedVersion(versionId);
    const payload = JSON.stringify(answers);
    if (payload.length > 200_000) throw new BadRequestException('answers payload is too large');
    return this.db.transaction(async (client) => {
      const current = await client.query(
        'select revision,status from questionnaire_answers where tenant_id=$1 and version_id=$2 for update',
        [tenant, versionId],
      );
      const row = current.rows[0];
      if (row?.status === 'approved') throw new ConflictException('Approved questionnaire is immutable');
      if ((row?.revision ?? 0) !== revision)
        throw new ConflictException({
          code: 'QUESTIONNAIRE_REVISION_CONFLICT',
          message: 'The questionnaire was changed by someone else',
          currentRevision: row?.revision ?? 0,
        });
      if (!row)
        return (
          await client.query('insert into questionnaire_answers(tenant_id,version_id,answers,revision) values($1,$2,$3,1) returning *', [
            tenant,
            versionId,
            payload,
          ])
        ).rows[0];
      // Editing a submitted/rejected questionnaire returns it to draft.
      return (
        await client.query(
          "update questionnaire_answers set answers=$3,revision=revision+1,status='draft',submitted_at=null,updated_at=now() where tenant_id=$1 and version_id=$2 returning *",
          [tenant, versionId, payload],
        )
      ).rows[0];
    });
  }

  async patchAnswer(tenant: string, versionId: string, key: string, value: unknown, revision: number) {
    if (!QUESTION_KEY.test(key)) throw new BadRequestException('Invalid question key');
    const existing = await this.answers(tenant, versionId);
    return this.save(tenant, versionId, { ...(existing.answers ?? {}), [key]: value }, revision);
  }

  async submit(tenant: string, versionId: string) {
    const p = await this.progress(tenant, versionId);
    if (p.missing.length)
      throw new ConflictException({ code: 'QUESTIONNAIRE_INCOMPLETE', message: 'Required questions are unanswered', missing: p.missing });
    const r = await this.db.query(
      "update questionnaire_answers set status='submitted',submitted_at=now(),updated_at=now() where tenant_id=$1 and version_id=$2 and status in ('draft','rejected') returning *",
      [tenant, versionId],
    );
    if (!r.rowCount) throw new ConflictException('Only a saved draft questionnaire can be submitted');
    return r.rows[0];
  }

  async approve(tenant: string, versionId: string) {
    const version = await this.publishedVersion(versionId);
    return this.db.transaction(async (client) => {
      const answer = (
        await client.query(
          "select answers from questionnaire_answers where tenant_id=$1 and version_id=$2 and status='submitted' for update",
          [tenant, versionId],
        )
      ).rows[0];
      if (!answer) throw new ConflictException('Only a submitted questionnaire can be approved');
      const answers = answer.answers ?? {};
      const mapped: string[] = [];
      for (const section of (version.sections ?? []) as Section[]) {
        if (section.repeatable) continue;
        for (const question of section.questions ?? []) {
          const target = question.mapping?.target;
          const value = answers[question.key];
          if (!target || !isAnswered(value)) continue;
          const textValue = typeof value === 'string' ? value.trim().slice(0, 1000) : '';
          if (!textValue) continue;
          if (target === 'tenant.name') await client.query('update tenants set name=$2,updated_at=now() where id=$1', [tenant, textValue]);
          if (target === 'location.address')
            await client.query(
              'update business_locations set address=$2 where tenant_id=$1 and id=(select id from business_locations where tenant_id=$1 order by created_at limit 1)',
              [tenant, textValue],
            );
          if (target === 'location.timezone' && /^[A-Za-z_]+\/[A-Za-z_]+$/.test(textValue))
            await client.query(
              'update business_locations set timezone=$2 where tenant_id=$1 and id=(select id from business_locations where tenant_id=$1 order by created_at limit 1)',
              [tenant, textValue],
            );
          mapped.push(`${question.key}->${target}`);
        }
      }
      const row = (
        await client.query(
          "update questionnaire_answers set status='approved',approved_at=now(),updated_at=now() where tenant_id=$1 and version_id=$2 returning *",
          [tenant, versionId],
        )
      ).rows[0];
      return { ...row, mappedFields: mapped };
    });
  }
}
