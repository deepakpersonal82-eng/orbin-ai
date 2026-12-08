import { BadRequestException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/client';
import { optQueryDate } from '../common/validation';

const MAX_TREND_DAYS = 366;

/** All periods are half-open [from, to) in UTC; omitted bounds are unbounded for overview and the last 30 days for trends. */
@Injectable()
export class AnalyticsService {
  constructor(private readonly db: DatabaseService) {}

  private range(from?: string, to?: string) {
    const f = optQueryDate(from, 'from');
    const t = optQueryDate(to, 'to');
    if (f && t && f >= t) throw new BadRequestException('from must be earlier than to');
    return [f, t] as const;
  }

  async overview(t: string, from?: string, to?: string) {
    const [f, e] = this.range(from, to);
    const window = 'tenant_id=$1 and ($2::timestamptz is null or created_at>=$2) and ($3::timestamptz is null or created_at<$3)';
    const [conversations, leads, appointments, customers, handovers] = await Promise.all([
      this.db.query(`select count(*)::int count from conversations where ${window}`, [t, f, e]),
      this.db.query(`select count(*)::int count from leads where ${window}`, [t, f, e]),
      this.db.query(
        // Booked in the period (created_at), consistent with the trends chart.
        'select status,count(*)::int count from appointments where tenant_id=$1 and ($2::timestamptz is null or created_at>=$2) and ($3::timestamptz is null or created_at<$3) group by status order by status',
        [t, f, e],
      ),
      this.db.query(`select count(*)::int count from customers where ${window}`, [t, f, e]),
      this.db.query(`select count(*)::int count from conversations where ${window} and status='human_handover'`, [t, f, e]),
    ]);
    return {
      from: f,
      to: e,
      conversations: conversations.rows[0].count,
      handovers: handovers.rows[0].count,
      leads: leads.rows[0].count,
      customers: customers.rows[0].count,
      appointments: appointments.rows,
    };
  }

  async trends(t: string, from?: string, to?: string) {
    const [f, e] = this.range(from, to);
    const end = e ? new Date(e) : new Date();
    const start = f ? new Date(f) : new Date(end.getTime() - 30 * 86400000);
    if ((end.getTime() - start.getTime()) / 86400000 > MAX_TREND_DAYS)
      throw new BadRequestException(`The trend range may span at most ${MAX_TREND_DAYS} days`);
    return (
      await this.db.query(
        `with days as (
         -- UTC calendar days that overlap [from, to); independent of the database session time zone.
         select (g at time zone 'UTC') as day, to_char(g,'YYYY-MM-DD') as label
           from generate_series(date_trunc('day',$2::timestamptz at time zone 'UTC'),($3::timestamptz - interval '1 microsecond') at time zone 'UTC',interval '1 day') g
       )
       select d.label as day,
              (select count(*)::int from conversations c where c.tenant_id=$1 and c.created_at>=d.day and c.created_at<d.day+interval '1 day') conversations,
              (select count(*)::int from leads l where l.tenant_id=$1 and l.created_at>=d.day and l.created_at<d.day+interval '1 day') leads,
              (select count(*)::int from appointments a where a.tenant_id=$1 and a.created_at>=d.day and a.created_at<d.day+interval '1 day') appointments
         from days d order by d.day`,
        [t, start.toISOString(), end.toISOString()],
      )
    ).rows;
  }

  async exportCsv(t: string, from?: string, to?: string) {
    const rows = await this.trends(t, from, to);
    const fields = ['day', 'conversations', 'leads', 'appointments'];
    const escape = (value: unknown) => {
      const text = String(value ?? '');
      return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const csv = [fields.join(','), ...rows.map((row) => fields.map((field) => escape(row[field])).join(','))].join('\r\n') + '\r\n';
    return Buffer.from(csv, 'utf8');
  }

  async exportPdf(t: string, from?: string, to?: string) {
    const rows = await this.trends(t, from, to);
    const lines = [
      'ORBIN AI analytics trends',
      'Day                 Conversations  Leads  Appointments',
      ...rows.map(
        (row) =>
          `${String(row.day).padEnd(20)}${String(row.conversations).padStart(14)}${String(row.leads).padStart(7)}${String(row.appointments).padStart(14)}`,
      ),
    ];
    // A deliberately small, dependency-free PDF writer. Text is sanitized and each line is bounded.
    const escape = (value: string) => value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    // Paginate: 50 lines per US-letter page, repeating the title and header row on each page.
    const PER_PAGE = 50;
    const [title, header, ...body] = lines;
    const pages: string[][] = [];
    for (let i = 0; i < Math.max(body.length, 1); i += PER_PAGE - 2)
      pages.push([i === 0 ? title : `${title} (continued)`, header, ...body.slice(i, i + PER_PAGE - 2)]);
    const stream = (pageLines: string[]) =>
      [
        'BT',
        '/F1 9 Tf',
        '50 760 Td',
        ...pageLines.flatMap((line, index) => [index ? '0 -14 Td' : '', `(${escape(line.slice(0, 110))}) Tj`]),
        'ET',
      ]
        .filter(Boolean)
        .join('\n');
    // Object layout: 1 catalog, 2 page tree, 3 font, then a (page, contents) pair per page.
    const pageIds = pages.map((_, i) => 4 + i * 2);
    const objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`,
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      ...pages.flatMap((pageLines, i) => {
        const content = stream(pageLines);
        return [
          `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageIds[i] + 1} 0 R >>`,
          `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
        ];
      }),
    ];
    let pdf = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
    const offsets = [0];
    for (let i = 0; i < objects.length; i++) {
      offsets.push(Buffer.byteLength(pdf, 'latin1'));
      pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
    }
    const xref = Buffer.byteLength(pdf, 'latin1');
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
      .slice(1)
      .map((offset) => `${String(offset).padStart(10, '0')} 00000 n `)
      .join('\n')}\ntrailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(pdf, 'latin1');
  }
}
