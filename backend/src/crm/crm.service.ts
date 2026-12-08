import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/client';
import { isUuid, optEmail, optString, optUuid, reqString } from '../common/validation';

import { CALLBACK_CHANNELS, LEAD_STAGES } from '../meta/options';

/** SQL expression: the tag names of customer row `c`, sorted. */
const TAGS_OF_CUSTOMER =
  "coalesce((select array_agg(tg.name order by tg.name) from customer_tag_links l join customer_tags tg on tg.id=l.tag_id where l.tenant_id=c.tenant_id and l.customer_id=c.id), '{}')";
const MESSAGE_PAGE_DEFAULT = 500;
const MESSAGE_PAGE_MAX = 500;

function decodeMessageCursor(value: string) {
  try {
    const cursor = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as { createdAt?: string; id?: string };
    if (!cursor.createdAt || !cursor.id || !isUuid(cursor.id) || Number.isNaN(new Date(cursor.createdAt).getTime()))
      throw new Error('invalid');
    return { createdAt: cursor.createdAt, id: cursor.id };
  } catch {
    throw new BadRequestException('before must be a valid message cursor');
  }
}

function encodeMessageCursor(row: { created_at: string | Date; id: string }) {
  return Buffer.from(JSON.stringify({ createdAt: new Date(row.created_at).toISOString(), id: row.id })).toString('base64url');
}

@Injectable()
export class CrmService {
  constructor(private readonly db: DatabaseService) {}

  async customers(t: string) {
    return (
      await this.db.query(
        `select c.*, ${TAGS_OF_CUSTOMER} tags from customers c where c.tenant_id=$1 order by c.created_at desc limit 500`,
        [t],
      )
    ).rows;
  }

  async customer(t: string, id: string) {
    const r = await this.db.query(`select c.*, ${TAGS_OF_CUSTOMER} tags from customers c where c.tenant_id=$1 and c.id=$2`, [t, id]);
    if (!r.rowCount) throw new NotFoundException('Customer not found');
    return r.rows[0];
  }

  private async assertCustomer(t: string, id: string) {
    await this.customer(t, id);
  }

  async notes(t: string, customerId: string) {
    await this.assertCustomer(t, customerId);
    return (
      await this.db.query('select * from customer_notes where tenant_id=$1 and customer_id=$2 order by created_at desc limit 500', [
        t,
        customerId,
      ])
    ).rows;
  }

  async addNote(t: string, authorId: string, customerId: string, b: any) {
    await this.assertCustomer(t, customerId);
    const body = reqString(b, 'body', 10000);
    return (
      await this.db.query('insert into customer_notes(tenant_id,customer_id,author_id,body) values($1,$2,$3,$4) returning *', [
        t,
        customerId,
        authorId,
        body,
      ])
    ).rows[0];
  }

  async consents(t: string, customerId: string) {
    await this.assertCustomer(t, customerId);
    return (
      await this.db.query('select * from customer_consents where tenant_id=$1 and customer_id=$2 order by created_at desc', [t, customerId])
    ).rows;
  }

  async setConsent(t: string, customerId: string, b: any) {
    await this.assertCustomer(t, customerId);
    const type = reqString(b, 'consentType', 80);
    const source = optString(b, 'source', 80) ?? 'staff';
    if (typeof b?.granted !== 'boolean') throw new BadRequestException('granted must be a boolean');
    return (
      await this.db.query(
        'insert into customer_consents(tenant_id,customer_id,consent_type,granted,source) values($1,$2,$3,$4,$5) returning *',
        [t, customerId, type, b.granted, source],
      )
    ).rows[0];
  }

  async createCallback(t: string, requestedBy: string, customerId: string, b: any) {
    await this.assertCustomer(t, customerId);
    const scheduledAt = optString(b, 'scheduledAt', 80);
    const channel = reqString(b, 'channel', 20);
    if (!scheduledAt || Number.isNaN(new Date(scheduledAt).getTime())) throw new BadRequestException('scheduledAt must be a valid date');
    if (!CALLBACK_CHANNELS.includes(channel)) throw new BadRequestException('Invalid callback channel');
    return (
      await this.db.query(
        'insert into customer_callbacks(tenant_id,customer_id,requested_by,scheduled_at,channel,notes) values($1,$2,$3,$4,$5,$6) returning *',
        [t, customerId, requestedBy, scheduledAt, channel, optString(b, 'notes', 2000) ?? null],
      )
    ).rows[0];
  }

  /** Tags in use in the workspace, with how many customers carry each. */
  async tags(t: string) {
    return (
      await this.db.query(
        `select tg.id,tg.name,count(l.customer_id)::int customers from customer_tags tg
           left join customer_tag_links l on l.tag_id=tg.id and l.tenant_id=tg.tenant_id
          where tg.tenant_id=$1 group by tg.id order by tg.name`,
        [t],
      )
    ).rows;
  }

  /** Replaces a customer's tags with the given names, creating tags that do not exist yet. Unused tags are removed. */
  async setTags(t: string, customerId: string, b: any) {
    await this.assertCustomer(t, customerId);
    const input = b?.tags;
    if (!Array.isArray(input) || input.length > 20 || input.some((x: unknown) => typeof x !== 'string'))
      throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'tags must be an array of at most 20 strings' });
    const byKey = new Map<string, string>();
    for (const raw of input as string[]) {
      const name = raw.trim().replace(/\s+/g, ' ');
      if (!name) continue;
      if (name.length > 80) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'A tag is at most 80 characters' });
      byKey.set(name.toLowerCase(), byKey.get(name.toLowerCase()) ?? name);
    }
    const names = [...byKey.values()];
    await this.db.transaction(async (client) => {
      // Reuse an existing tag whatever its letter case, so "VIP" and "vip" stay one tag.
      const existing = (
        await client.query('select id,lower(name) k from customer_tags where tenant_id=$1 and lower(name)=any($2::text[])', [
          t,
          [...byKey.keys()],
        ])
      ).rows;
      const ids = existing.map((r) => r.id as string);
      for (const name of names.filter((n) => !existing.some((e) => e.k === n.toLowerCase())))
        ids.push(
          (
            await client.query(
              'insert into customer_tags(tenant_id,name) values($1,$2) on conflict (tenant_id,name) do update set name=excluded.name returning id',
              [t, name],
            )
          ).rows[0].id,
        );
      await client.query('delete from customer_tag_links where tenant_id=$1 and customer_id=$2 and not (tag_id=any($3::uuid[]))', [
        t,
        customerId,
        ids,
      ]);
      await client.query(
        'insert into customer_tag_links(tenant_id,customer_id,tag_id) select $1,$2,x from unnest($3::uuid[]) x on conflict do nothing',
        [t, customerId, ids],
      );
      await client.query(
        'delete from customer_tags tg where tg.tenant_id=$1 and not exists (select 1 from customer_tag_links l where l.tag_id=tg.id)',
        [t],
      );
    });
    return (await this.db.query(`select ${TAGS_OF_CUSTOMER} tags from customers c where c.tenant_id=$1 and c.id=$2`, [t, customerId]))
      .rows[0];
  }

  async callbacks(t: string, customerId: string) {
    await this.assertCustomer(t, customerId);
    return (
      await this.db.query('select * from customer_callbacks where tenant_id=$1 and customer_id=$2 order by scheduled_at desc limit 500', [
        t,
        customerId,
      ])
    ).rows;
  }

  async assignCustomer(t: string, customerId: string, b: any) {
    await this.assertCustomer(t, customerId);
    const userId = optUuid(b, 'userId') ?? null;
    if (userId) await this.assertTenantUser(t, userId);
    const r = await this.db.query('update customers set assigned_to=$3,updated_at=now() where tenant_id=$1 and id=$2 returning *', [
      t,
      customerId,
      userId,
    ]);
    return r.rows[0];
  }

  async assignLead(t: string, id: string, b: any) {
    const userId = optUuid(b, 'userId') ?? null;
    if (userId) await this.assertTenantUser(t, userId);
    const r = await this.db.query('update leads set assigned_to=$3 where tenant_id=$1 and id=$2 returning *', [t, id, userId]);
    if (!r.rowCount) throw new NotFoundException('Lead not found');
    return r.rows[0];
  }

  async assignConversation(t: string, id: string, b: any) {
    const userId = optUuid(b, 'userId') ?? null;
    if (userId) await this.assertTenantUser(t, userId);
    const r = await this.db.query('update conversations set assigned_to=$3,updated_at=now() where tenant_id=$1 and id=$2 returning *', [
      t,
      id,
      userId,
    ]);
    if (!r.rowCount) throw new NotFoundException('Conversation not found');
    return r.rows[0];
  }

  private async assertTenantUser(t: string, userId: string) {
    const r = await this.db.query('select 1 from memberships where tenant_id=$1 and user_id=$2', [t, userId]);
    if (!r.rowCount) throw new NotFoundException('Assigned user is not a member of this tenant');
  }

  async createCustomer(t: string, b: any) {
    const name = optString(b, 'name', 200) ?? null;
    const email = optEmail(b, 'email') ?? null;
    const phone = optString(b, 'phone', 40) ?? null;
    if (!name && !email && !phone) throw new BadRequestException('At least one of name, email or phone is required');
    return (
      await this.db.query('insert into customers(tenant_id,name,email,phone) values($1,$2,$3,$4) returning *', [t, name, email, phone])
    ).rows[0];
  }

  async leads(t: string, stage?: string) {
    if (stage && !LEAD_STAGES.includes(stage)) throw new BadRequestException(`stage must be one of ${LEAD_STAGES.join(', ')}`);
    return (
      await this.db.query('select * from leads where tenant_id=$1 and ($2::text is null or stage=$2) order by created_at desc limit 500', [
        t,
        stage || null,
      ])
    ).rows;
  }

  async createLead(t: string, b: any) {
    const customerId = optUuid(b, 'customerId');
    const stage = optString(b, 'stage', 20) ?? 'new';
    if (!LEAD_STAGES.includes(stage)) throw new BadRequestException(`stage must be one of ${LEAD_STAGES.join(', ')}`);
    // Foreign keys ignore RLS, so the customer must be checked against this tenant explicitly.
    if (customerId) await this.customer(t, customerId);
    return (
      await this.db.query('insert into leads(tenant_id,customer_id,stage,source,request) values($1,$2,$3,$4,$5) returning *', [
        t,
        customerId ?? null,
        stage,
        optString(b, 'source', 50) ?? 'manual',
        optString(b, 'request', 5000) ?? null,
      ])
    ).rows[0];
  }

  async updateLeadStage(t: string, id: string, b: any) {
    const stage = reqString(b, 'stage', 20);
    if (!LEAD_STAGES.includes(stage)) throw new BadRequestException(`stage must be one of ${LEAD_STAGES.join(', ')}`);
    const r = await this.db.query('update leads set stage=$3 where tenant_id=$1 and id=$2 returning *', [t, id, stage]);
    if (!r.rowCount) throw new NotFoundException('Lead not found');
    return r.rows[0];
  }

  async conversations(t: string) {
    return (await this.db.query('select * from conversations where tenant_id=$1 order by updated_at desc limit 200', [t])).rows;
  }

  async messages(t: string, id: string, before?: string, rawLimit?: string) {
    const c = await this.db.query('select id from conversations where tenant_id=$1 and id=$2', [t, id]);
    if (!c.rowCount) throw new NotFoundException('Conversation not found');
    const paged = before !== undefined || rawLimit !== undefined;
    const limit = rawLimit === undefined || rawLimit === '' ? MESSAGE_PAGE_DEFAULT : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > MESSAGE_PAGE_MAX)
      throw new BadRequestException(`limit must be an integer between 1 and ${MESSAGE_PAGE_MAX}`);
    const cursor = before === undefined || before === '' ? undefined : decodeMessageCursor(before);
    const rows = (
      await this.db.query(
        `select id,tenant_id,conversation_id,role,text,citations,created_at from (
           select id,tenant_id,conversation_id,role,text,citations,created_at from messages
            where tenant_id=$1 and conversation_id=$2
              and ($3::timestamptz is null or (created_at,id) < ($3::timestamptz,$4::uuid))
            order by created_at desc,id desc limit $5
         ) page order by created_at,id`,
        [t, id, cursor?.createdAt ?? null, cursor?.id ?? null, limit + 1],
      )
    ).rows;
    // Rows are the newest `limit + 1` messages in chronological order; the extra row (if any) is the OLDEST one and
    // only signals that earlier messages exist. Keep the newest `limit`, and page backwards from the oldest kept row.
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(rows.length - limit) : rows;
    if (!paged) return page;
    return { messages: page, nextCursor: hasMore ? encodeMessageCursor(page[0]) : null };
  }

  /** A staff reply takes the conversation over from the AI (fenced by bumping state_version). */
  async reply(t: string, id: string, b: any) {
    const text = reqString(b, 'text', 5000);
    return this.db.transaction(async (client) => {
      const c = await client.query(
        "update conversations set status='human_handover',updated_at=now(),state_version=state_version+1 where tenant_id=$1 and id=$2 and status<>'closed' returning id",
        [t, id],
      );
      if (!c.rowCount) {
        const exists = await client.query('select status from conversations where tenant_id=$1 and id=$2', [t, id]);
        if (!exists.rowCount) throw new NotFoundException('Conversation not found');
        throw new ConflictException('Conversation is closed');
      }
      return (
        await client.query("insert into messages(tenant_id,conversation_id,role,text) values($1,$2,'staff',$3) returning *", [t, id, text])
      ).rows[0];
    });
  }

  async handover(t: string, id: string) {
    return this.transition(t, id, 'human_handover', "status='ai_handling'", 'Conversation is already in human handover or closed');
  }

  async returnToAi(t: string, id: string) {
    return this.transition(t, id, 'ai_handling', "status='human_handover'", 'Conversation is not in human handover');
  }

  private async transition(t: string, id: string, next: string, fromClause: string, conflict: string) {
    const r = await this.db.query(
      `update conversations set status=$3,updated_at=now(),state_version=state_version+1 where tenant_id=$1 and id=$2 and ${fromClause} returning *`,
      [t, id, next],
    );
    if (!r.rowCount) {
      const exists = await this.db.query('select id from conversations where tenant_id=$1 and id=$2', [t, id]);
      if (!exists.rowCount) throw new NotFoundException('Conversation not found');
      throw new ConflictException(conflict);
    }
    return r.rows[0];
  }
}
