import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseService } from '../database/client';
import { AuthService } from '../auth/auth.service';
import { optBool, optEmail, optInt, optString, reqDate, reqDay, reqInt, reqString, timeToMinutes } from '../common/validation';
import { MailService } from '../infrastructure/mail/mail.service';
import { storedStarterKit } from '../business-categories/category-profile';

import { INVITE_ROLES as INVITABLE_ROLES } from '../meta/options';

@Injectable()
export class BusinessService {
  constructor(
    private readonly db: DatabaseService,
    private readonly auth: AuthService,
    private readonly mail: MailService,
  ) {}

  async tenant(id: string) {
    const r = await this.db.query(
      `select t.id,t.name,t.slug,t.status,t.business_category_id,bc.code business_category,bc.label business_category_label,
              l.address,l.timezone
         from tenants t
         left join business_categories bc on bc.id=t.business_category_id
         left join lateral (select address,timezone from business_locations where tenant_id=t.id order by created_at limit 1) l on true
        where t.id=$1`,
      [id],
    );
    if (!r.rowCount) throw new NotFoundException('Tenant not found');
    return r.rows[0];
  }

  async updateTenant(id: string, body: any) {
    const name = optString(body, 'name', 200);
    const slug = optString(body, 'slug', 80);
    const timezone = optString(body, 'timezone', 64);
    const address = optString(body, 'address', 500);
    if (name === null) throw new BadRequestException('name cannot be empty');
    if (slug !== undefined && (slug === null || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)))
      throw new BadRequestException('slug must contain lower-case letters, digits and single hyphens');
    if (timezone) {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: timezone });
      } catch {
        throw new BadRequestException('timezone must be an IANA time zone');
      }
    }
    try {
      return await this.db
        .transaction(async (client) => {
          const r = await client.query(
            'update tenants set name=coalesce($2,name),slug=coalesce($3,slug),updated_at=now() where id=$1 returning id',
            [id, name ?? null, slug ?? null],
          );
          if (!r.rowCount) throw new NotFoundException('Tenant not found');
          if (timezone || address) {
            const loc = await client.query(
              'update business_locations set timezone=coalesce($2,timezone),address=coalesce($3,address) where id=(select id from business_locations where tenant_id=$1 order by created_at limit 1) returning id',
              [id, timezone ?? null, address ?? null],
            );
            if (!loc.rowCount && address)
              await client.query("insert into business_locations(tenant_id,address,timezone) values($1,$2,coalesce($3,'Asia/Kolkata'))", [
                id,
                address,
                timezone ?? null,
              ]);
          }
          return r.rows[0];
        })
        .then(() => this.tenant(id));
    } catch (error: any) {
      if (error?.code === '23505') throw new ConflictException('Slug is already in use');
      throw error;
    }
  }

  async onboarding(id: string) {
    await this.db.query('select refresh_onboarding_status($1)', [id]);
    const tenant = await this.tenant(id);
    const c = (
      await this.db.query(
        `select exists(select 1 from services where tenant_id=$1 and deleted_at is null and active) services,
              exists(select 1 from business_faqs where tenant_id=$1 and active) faqs,
              exists(select 1 from business_hours where tenant_id=$1) hours,
              exists(select 1 from appointment_settings where tenant_id=$1 and enabled) appointment_settings,
              exists(select 1 from ai_employees where tenant_id=$1 and status in ('ready_for_testing','active','paused')) ai_employee`,
        [id],
      )
    ).rows[0];
    const checklist = {
      profile: Boolean(tenant.name && tenant.address),
      services: c.services,
      faqs: c.faqs,
      hours: c.hours,
      appointmentSettings: c.appointment_settings,
      aiEmployee: c.ai_employee,
    };
    const completed = Object.values(checklist).filter(Boolean).length;
    const state = (await this.db.query('select status from onboarding_records where tenant_id=$1', [id])).rows[0];
    return { status: state?.status ?? 'BUSINESS_PROFILE_PENDING', checklist, completed, total: Object.keys(checklist).length };
  }

  /** Suggestions for the tenant's business category, each marked when the business already has it. */
  async starterKit(id: string) {
    const category = (
      await this.db.query(
        'select bc.code,bc.label,bc.starter_kit from tenants t join business_categories bc on bc.id=t.business_category_id where t.id=$1',
        [id],
      )
    ).rows[0];
    const kit = storedStarterKit(category?.starter_kit);
    const existing = (
      await this.db.query(
        `select (select coalesce(array_agg(lower(name)),'{}') from services where tenant_id=$1 and deleted_at is null) services,
                (select coalesce(array_agg(lower(question)),'{}') from business_faqs where tenant_id=$1 and active) faqs,
                (select coalesce(array_agg(distinct policy_type),'{}') from business_policies where tenant_id=$1) policies`,
        [id],
      )
    ).rows[0];
    const has = (list: string[], value: string) => list.includes(value.toLowerCase());
    return {
      categoryCode: category?.code ?? null,
      categoryLabel: category?.label ?? null,
      services: kit.services.map((s) => ({ ...s, added: has(existing.services, s.name) })),
      faqs: kit.faqs.map((f) => ({ ...f, added: has(existing.faqs, f.question) })),
      policies: kit.policies.map((p) => ({ ...p, added: has(existing.policies, p.type) })),
    };
  }

  /**
   * Adds the chosen starter items (by service name, FAQ question and policy type) from the tenant's own category kit.
   * Items the business already has are skipped, so applying twice never duplicates anything.
   */
  async applyStarterKit(id: string, b: any, permissions: string[]) {
    const pick = (field: string) => {
      const v = b?.[field];
      if (v === undefined || v === null) return [] as string[];
      if (!Array.isArray(v) || v.some((x) => typeof x !== 'string') || v.length > 50)
        throw new BadRequestException({ code: 'VALIDATION_ERROR', message: `${field} must be an array of strings` });
      return v.map((x: string) => x.trim().toLowerCase());
    };
    const wanted = { services: pick('services'), faqs: pick('faqs'), policies: pick('policies') };
    if (wanted.services.length && !permissions.includes('services.manage'))
      throw new ForbiddenException('services.manage is required to add services');
    if ((wanted.faqs.length || wanted.policies.length) && !permissions.includes('knowledge.manage'))
      throw new ForbiddenException('knowledge.manage is required to add FAQs and policies');
    const kit = await this.starterKit(id);
    const services = kit.services.filter((s) => !s.added && wanted.services.includes(s.name.toLowerCase()));
    const faqs = kit.faqs.filter((f) => !f.added && wanted.faqs.includes(f.question.toLowerCase()));
    const policies = kit.policies.filter((p) => !p.added && wanted.policies.includes(p.type.toLowerCase()));
    await this.db.transaction(async (client) => {
      for (const s of services)
        await client.query(
          'insert into services(tenant_id,name,description,price_minor,currency,duration_min,buffer_min) values($1,$2,$3,$4,$5,$6,$7)',
          [id, s.name, s.description ?? null, s.priceMinor, s.currency, s.durationMin, s.bufferMin],
        );
      for (const f of faqs)
        await client.query('insert into business_faqs(tenant_id,question,answer) values($1,$2,$3)', [id, f.question, f.answer]);
      for (const p of policies) {
        // Same lock as upsertPolicy, so a concurrent edit cannot produce a duplicate version.
        await client.query('select pg_advisory_xact_lock(hashtext($1))', [`policy:${id}:${p.type}`]);
        await client.query(
          `insert into business_policies(tenant_id,policy_type,body,version)
           select $1,$2,$3,1 where not exists (select 1 from business_policies where tenant_id=$1 and policy_type=$2)`,
          [id, p.type, p.body],
        );
      }
    });
    return { added: { services: services.length, faqs: faqs.length, policies: policies.length } };
  }

  async services(id: string) {
    return (await this.db.query('select * from services where tenant_id=$1 and deleted_at is null order by name', [id])).rows;
  }

  async createService(id: string, b: any) {
    const name = reqString(b, 'name', 200);
    const durationMin = reqInt(b, 'durationMin', 5, 24 * 60);
    const priceMinor = optInt(b, 'priceMinor', 0, 1_000_000_000) ?? 0;
    const bufferMin = optInt(b, 'bufferMin', 0, 24 * 60) ?? 0;
    const currency = (optString(b, 'currency', 3) ?? 'INR').toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) throw new BadRequestException('currency must be an ISO-4217 code');
    return (
      await this.db.query(
        'insert into services(tenant_id,name,description,price_minor,currency,duration_min,buffer_min) values($1,$2,$3,$4,$5,$6,$7) returning *',
        [id, name, optString(b, 'description', 2000) ?? null, priceMinor, currency, durationMin, bufferMin],
      )
    ).rows[0];
  }

  async updateService(id: string, serviceId: string, b: any) {
    const name = optString(b, 'name', 200);
    if (name === null) throw new BadRequestException('name cannot be empty');
    const r = await this.db.query(
      `update services set name=coalesce($3,name),description=case when $4::boolean then $5 else description end,
              price_minor=coalesce($6,price_minor),duration_min=coalesce($7,duration_min),buffer_min=coalesce($8,buffer_min),active=coalesce($9,active)
        where tenant_id=$1 and id=$2 and deleted_at is null returning *`,
      [
        id,
        serviceId,
        name ?? null,
        b?.description !== undefined,
        optString(b, 'description', 2000) ?? null,
        optInt(b, 'priceMinor', 0, 1_000_000_000) ?? null,
        optInt(b, 'durationMin', 5, 1440) ?? null,
        optInt(b, 'bufferMin', 0, 1440) ?? null,
        optBool(b, 'active') ?? null,
      ],
    );
    if (!r.rowCount) throw new NotFoundException('Service not found');
    return r.rows[0];
  }

  async deleteService(id: string, serviceId: string) {
    const r = await this.db.query(
      'update services set deleted_at=now(),active=false where tenant_id=$1 and id=$2 and deleted_at is null returning id',
      [id, serviceId],
    );
    if (!r.rowCount) throw new NotFoundException('Service not found');
    return { success: true };
  }

  async faqs(id: string) {
    return (await this.db.query('select * from business_faqs where tenant_id=$1 and active order by created_at desc', [id])).rows;
  }

  async createFaq(id: string, b: any) {
    return (
      await this.db.query('insert into business_faqs(tenant_id,question,answer) values($1,$2,$3) returning *', [
        id,
        reqString(b, 'question', 1000),
        reqString(b, 'answer', 5000),
      ])
    ).rows[0];
  }

  async updateFaq(id: string, faqId: string, b: any) {
    const question = optString(b, 'question', 1000);
    const answer = optString(b, 'answer', 5000);
    if (question === null || answer === null) throw new BadRequestException('question and answer cannot be empty');
    const r = await this.db.query(
      'update business_faqs set question=coalesce($3,question),answer=coalesce($4,answer) where tenant_id=$1 and id=$2 and active returning *',
      [id, faqId, question ?? null, answer ?? null],
    );
    if (!r.rowCount) throw new NotFoundException('FAQ not found');
    return r.rows[0];
  }

  /** FAQs are deactivated, not erased, so history and exports keep them. */
  async deleteFaq(id: string, faqId: string) {
    const r = await this.db.query('update business_faqs set active=false where tenant_id=$1 and id=$2 and active returning id', [
      id,
      faqId,
    ]);
    if (!r.rowCount) throw new NotFoundException('FAQ not found');
    return { success: true };
  }

  async policies(id: string) {
    return (
      await this.db.query(
        'select distinct on (policy_type) * from business_policies where tenant_id=$1 order by policy_type,version desc',
        [id],
      )
    ).rows;
  }

  async upsertPolicy(id: string, type: string, b: any) {
    if (!/^[a-z][a-z0-9_]{1,63}$/.test(type)) throw new BadRequestException('Policy type must be a lower-case identifier');
    const body = reqString(b, 'body', 20000);
    return this.db.transaction(async (client) => {
      // Serialize concurrent edits of the same policy so versions stay gap-free and unique.
      await client.query('select pg_advisory_xact_lock(hashtext($1))', [`policy:${id}:${type}`]);
      const v = await client.query(
        'select coalesce(max(version),0)+1 version from business_policies where tenant_id=$1 and policy_type=$2',
        [id, type],
      );
      return (
        await client.query('insert into business_policies(tenant_id,policy_type,body,version) values($1,$2,$3,$4) returning *', [
          id,
          type,
          body,
          v.rows[0].version,
        ])
      ).rows[0];
    });
  }

  async hours(id: string) {
    return (await this.db.query('select * from business_hours where tenant_id=$1 order by weekday', [id])).rows;
  }

  async saveHours(id: string, body: unknown) {
    if (!Array.isArray(body) || !body.length || body.length > 7)
      throw new BadRequestException('hours must be an array of 1-7 weekday entries');
    const seen = new Set<number>();
    const rows = body.map((h: any, i) => {
      const weekday = reqInt(h, 'weekday', 0, 6);
      if (seen.has(weekday)) throw new BadRequestException(`hours[${i}].weekday is duplicated`);
      seen.add(weekday);
      const isClosed = h?.isClosed === true;
      if (isClosed) return [weekday, true, null, null];
      const open = timeToMinutes(h?.openTime, `hours[${i}].openTime`);
      const close = timeToMinutes(h?.closeTime, `hours[${i}].closeTime`);
      if (close <= open) throw new BadRequestException(`hours[${i}].closeTime must be after openTime`);
      return [weekday, false, h.openTime, h.closeTime];
    });
    await this.db.transaction(async (client) => {
      for (const [weekday, isClosed, open, close] of rows) {
        await client.query(
          'insert into business_hours(tenant_id,weekday,is_closed,open_time,close_time) values($1,$2,$3,$4,$5) on conflict(tenant_id,weekday) do update set is_closed=excluded.is_closed,open_time=excluded.open_time,close_time=excluded.close_time',
          [id, weekday, isClosed, open, close],
        );
      }
    });
    return this.hours(id);
  }

  async holidays(id: string) {
    return (
      await this.db.query(
        'select id,tenant_id,holiday_date::text as holiday_date,name from holidays where tenant_id=$1 order by holiday_date',
        [id],
      )
    ).rows;
  }

  async renameHoliday(id: string, holidayId: string, b: any) {
    const r = await this.db.query(
      'update holidays set name=$3 where tenant_id=$1 and id=$2 returning id,tenant_id,holiday_date::text as holiday_date,name',
      [id, holidayId, reqString(b, 'name', 200)],
    );
    if (!r.rowCount) throw new NotFoundException('Holiday not found');
    return r.rows[0];
  }

  /** Removing a holiday reopens that date for bookings. */
  async deleteHoliday(id: string, holidayId: string) {
    const r = await this.db.query('delete from holidays where tenant_id=$1 and id=$2 returning id', [id, holidayId]);
    if (!r.rowCount) throw new NotFoundException('Holiday not found');
    return { success: true };
  }

  async addHoliday(id: string, b: any) {
    const date = reqDay(b?.date, 'date');
    try {
      return (
        await this.db.query(
          'insert into holidays(tenant_id,holiday_date,name) values($1,$2,$3) returning id,tenant_id,holiday_date::text as holiday_date,name',
          [id, date, reqString(b, 'name', 200)],
        )
      ).rows[0];
    } catch (error: any) {
      if (error?.code === '23505') throw new ConflictException('A holiday already exists on this date');
      throw error;
    }
  }

  async staff(id: string) {
    return (
      await this.db.query(
        `select sp.*,u.email from staff_profiles sp left join users u on u.id=sp.user_id where sp.tenant_id=$1 and sp.active=true order by sp.display_name`,
        [id],
      )
    ).rows;
  }

  async createStaff(id: string, b: any) {
    return (
      await this.db.query('insert into staff_profiles(tenant_id,display_name,designation) values($1,$2,$3) returning *', [
        id,
        reqString(b, 'displayName', 120),
        optString(b, 'designation', 80) ?? 'staff',
      ])
    ).rows[0];
  }

  async inviteStaff(id: string, b: any, inviter: { permissions?: string[] }) {
    const email = optEmail(b, 'email');
    if (!email) throw new BadRequestException('email is required');
    const role = String(b?.role ?? 'staff').toLowerCase() === 'employee' ? 'staff' : String(b?.role ?? 'staff').toLowerCase();
    if (!INVITABLE_ROLES.includes(role)) throw new BadRequestException(`role must be one of ${INVITABLE_ROLES.join(', ')}`);
    // Only users who can manage the tenant may grant administrator access.
    if (role === 'admin' && !inviter.permissions?.includes('tenant.manage'))
      throw new ForbiddenException('Only tenant administrators can invite administrators');
    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const row = await this.db.transaction(async (client) => {
      const invitation = (
        await client.query(
          "insert into invitations(tenant_id,email,role_code,token_hash,expires_at) values($1,$2,$3,$4,now()+interval '7 days') returning id,email,role_code,expires_at",
          [id, email, role, tokenHash],
        )
      ).rows[0];
      const business = (await client.query('select name from tenants where id=$1', [id])).rows[0];
      await this.mail.enqueue(client, id, email, { kind: 'invitation', token, businessName: business?.name ?? 'your team', role });
      return invitation;
    });
    return { ...row, invitationToken: this.auth.devToken(token) };
  }

  private async assertStaff(id: string, staffId: string) {
    const staff = await this.db.query('select id from staff_profiles where tenant_id=$1 and id=$2 and active=true', [id, staffId]);
    if (!staff.rowCount) throw new NotFoundException('Staff member not found');
  }

  async availability(id: string, staffId: string) {
    await this.assertStaff(id, staffId);
    return (
      await this.db.query(
        'select sa.* from staff_availability sa join staff_profiles sp on sp.id=sa.staff_id where sp.tenant_id=$1 and sa.staff_id=$2 order by weekday',
        [id, staffId],
      )
    ).rows;
  }

  async saveAvailability(id: string, staffId: string, body: unknown) {
    await this.assertStaff(id, staffId);
    if (!Array.isArray(body) || body.length > 7) throw new BadRequestException('hours must be an array of at most 7 weekday entries');
    const seen = new Set<number>();
    const rows = body.map((h: any, i) => {
      const weekday = reqInt(h, 'weekday', 0, 6);
      if (seen.has(weekday)) throw new BadRequestException(`hours[${i}].weekday is duplicated`);
      seen.add(weekday);
      const start = timeToMinutes(h?.startTime, `hours[${i}].startTime`);
      const end = timeToMinutes(h?.endTime, `hours[${i}].endTime`);
      if (end <= start) throw new BadRequestException(`hours[${i}].endTime must be after startTime`);
      return [weekday, h.startTime, h.endTime];
    });
    await this.db.transaction(async (client) => {
      // PUT replaces the weekly schedule: weekdays that are not listed become unavailable.
      await client.query('delete from staff_availability where staff_id=$1', [staffId]);
      for (const [weekday, start, end] of rows) {
        await client.query('insert into staff_availability(staff_id,weekday,start_time,end_time) values($1,$2,$3,$4)', [
          staffId,
          weekday,
          start,
          end,
        ]);
      }
    });
    return this.availability(id, staffId);
  }

  async timeOff(id: string, staffId: string) {
    await this.assertStaff(id, staffId);
    return (await this.db.query('select * from staff_time_off where tenant_id=$1 and staff_id=$2 order by starts_at', [id, staffId])).rows;
  }

  async addTimeOff(id: string, staffId: string, b: any) {
    const startsAt = reqDate(b, 'startsAt');
    const endsAt = reqDate(b, 'endsAt');
    if (endsAt <= startsAt) throw new BadRequestException('endsAt must be after startsAt');
    const r = await this.db.query(
      'insert into staff_time_off(tenant_id,staff_id,starts_at,ends_at,reason) select $1,id,$3,$4,$5 from staff_profiles where tenant_id=$1 and id=$2 and active=true returning *',
      [id, staffId, startsAt.toISOString(), endsAt.toISOString(), optString(b, 'reason', 500) ?? null],
    );
    if (!r.rowCount) throw new NotFoundException('Staff member not found');
    return r.rows[0];
  }
}
