/**
 * Seeds DEMO data for local development:
 *   - a platform owner (super_admin) account for the ORBIN owner dashboard
 *   - ten dummy businesses (owners, plans, invoices, services, staff, customers, leads, conversations,
 *     appointments, AI employees, usage) spread over the last 60 days, one of them suspended
 *
 * Usage:  npm run db:seed:demo            (idempotent: existing demo records are left untouched)
 *
 * Refuses to run when NODE_ENV=production. Uses DATABASE_URL with the trusted system RLS context.
 */
import { argon2, randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import pg from 'pg';
import { DEMO } from './demo-constants.mjs';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed demo data when NODE_ENV=production.');
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}

const argon2id = promisify(argon2);
async function hashPassword(password) {
  const nonce = randomBytes(16);
  const derived = await argon2id('argon2id', { message: password, nonce, parallelism: 1, tagLength: 32, memory: 19456, passes: 2 });
  return `$argon2id$v=19$m=19456,t=2,p=1$${nonce.toString('base64url')}$${derived.toString('base64url')}`;
}

/* Deterministic pseudo-random numbers so re-seeding a fresh database gives the same demo. */
let seed = 20261206;
const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = (list) => list[Math.floor(rand() * list.length)];
const int = (min, max) => min + Math.floor(rand() * (max - min + 1));
const DAY = 86400000;
const ago = (days, hours = 0) => new Date(Date.now() - days * DAY - hours * 3600000);

const FIRST = [
  'Aarav',
  'Priya',
  'Rohan',
  'Ananya',
  'Vikram',
  'Sneha',
  'Arjun',
  'Kavya',
  'Rahul',
  'Isha',
  'Karan',
  'Meera',
  'Aditya',
  'Pooja',
  'Nikhil',
  'Riya',
  'Sahil',
  'Divya',
  'Varun',
  'Neha',
];
const LAST = ['Sharma', 'Patel', 'Iyer', 'Reddy', 'Gupta', 'Singh', 'Nair', 'Mehta', 'Kapoor', 'Joshi', 'Rao', 'Verma'];

const BUSINESSES = [
  {
    name: 'Smile Dental Studio',
    slug: 'demo-smile-dental',
    category: 'dental_clinic',
    plan: 'professional',
    age: 58,
    city: 'Bengaluru',
    services: [
      ['Dental cleaning', 150000, 45],
      ['Tooth filling', 250000, 60],
      ['Teeth whitening', 800000, 90],
      ['Consultation', 50000, 20],
    ],
  },
  {
    name: 'Glow Beauty Lounge',
    slug: 'demo-glow-beauty',
    category: 'beauty_wellness',
    plan: 'business',
    age: 52,
    city: 'Mumbai',
    services: [
      ['Facial', 180000, 60],
      ['Manicure', 70000, 40],
      ['Hair spa', 120000, 50],
    ],
  },
  {
    name: 'FitZone Gym',
    slug: 'demo-fitzone',
    category: 'fitness',
    plan: 'starter',
    age: 47,
    city: 'Pune',
    services: [
      ['Personal training', 100000, 60],
      ['Trial session', 0, 45],
      ['Diet consultation', 80000, 30],
    ],
  },
  {
    name: 'CityCare Clinic',
    slug: 'demo-citycare',
    category: 'healthcare',
    plan: 'business',
    age: 41,
    city: 'Delhi',
    services: [
      ['General consultation', 60000, 20],
      ['Health check-up', 350000, 90],
      ['Vaccination', 90000, 15],
    ],
  },
  {
    name: 'Urban Cuts Salon',
    slug: 'demo-urban-cuts',
    category: 'salon',
    plan: 'starter',
    age: 33,
    city: 'Hyderabad',
    services: [
      ['Haircut', 40000, 30],
      ['Beard trim', 20000, 15],
      ['Hair colour', 220000, 90],
    ],
  },
  {
    name: 'Spice Route Kitchen',
    slug: 'demo-spice-route',
    category: 'restaurant',
    plan: 'professional',
    age: 26,
    city: 'Chennai',
    services: [
      ['Table reservation', 0, 90],
      ['Private dining', 500000, 180],
    ],
  },
  {
    name: 'BrightPath Tutors',
    slug: 'demo-brightpath',
    category: 'education',
    plan: null,
    age: 19,
    city: 'Kolkata',
    services: [
      ['Maths tutoring', 90000, 60],
      ['Free demo class', 0, 45],
    ],
  },
  {
    name: 'Prime Realty',
    slug: 'demo-prime-realty',
    category: 'real_estate',
    plan: 'professional',
    age: 14,
    city: 'Gurugram',
    services: [
      ['Property site visit', 0, 60],
      ['Consultation call', 0, 30],
    ],
  },
  {
    name: 'Lakeview Homestay',
    slug: 'demo-lakeview',
    category: 'hospitality',
    plan: null,
    age: 8,
    city: 'Udaipur',
    services: [['Room booking enquiry', 0, 30]],
  },
  {
    name: 'QuickFix Legal',
    slug: 'demo-quickfix-legal',
    category: 'professional_services',
    plan: 'starter',
    age: 3,
    city: 'Ahmedabad',
    services: [['Legal consultation', 200000, 45]],
    suspended: true,
  },
];

// Seed all demo businesses; existing records are skipped safely on re-runs.
const SEED_BUSINESSES = BUSINESSES;

const CUSTOMER_QUESTIONS = [
  ['What are your opening hours?', 'We are open Monday to Saturday, 9:00 to 18:00.'],
  ['How much does it cost?', 'Prices depend on the service; I can share the full price list.'],
  ['Can I book for tomorrow morning?', 'Sure! I have 10:00 and 11:30 available tomorrow. Which works for you?'],
  ['Do you have parking?', 'Yes, free parking is available for customers.'],
  ['I want to reschedule my appointment', 'No problem. Which date would you prefer?'],
  ['Can I talk to a person?', 'Of course, connecting you with a team member now.'],
];

const client = new pg.Client({
  connectionString: url,
  connectionTimeoutMillis: Math.max(Number(process.env.DB_CONNECTION_TIMEOUT_MS ?? 30000), 30000),
  statement_timeout: Number(process.env.DB_STATEMENT_TIMEOUT_MS ?? 30000),
  query_timeout: Number(process.env.DB_STATEMENT_TIMEOUT_MS ?? 30000),
  lock_timeout: Number(process.env.DB_LOCK_TIMEOUT_MS ?? 5000),
});
console.log('[seed] connecting to PostgreSQL...');
await client.connect();
console.log('[seed] PostgreSQL connection established');
const q = (text, params) => client.query(text, params);

async function roleId(code) {
  return (await q('select id from roles where code=$1', [code])).rows[0]?.id;
}

async function upsertUser(email, password, displayName, phone) {
  const existing = await q('select id from users where email=$1', [email]);
  if (existing.rowCount) return { id: existing.rows[0].id, created: false };
  const id = (
    await q(
      "insert into users(email,password_hash,status,email_verified_at,display_name,phone) values($1,$2,'active',now(),$3,$4) returning id",
      [email, await hashPassword(password), displayName, phone],
    )
  ).rows[0].id;
  return { id, created: true };
}

async function seedPlatformOwner() {
  const p = DEMO.platform;
  let tenant = (await q('select id from tenants where slug=$1', [p.tenantSlug])).rows[0];
  if (!tenant)
    tenant = (await q("insert into tenants(name,slug,status) values($1,$2,'active') returning id", [p.tenantName, p.tenantSlug])).rows[0];
  const user = await upsertUser(p.email, p.password, 'Platform Owner', '+910000000000');
  await q(
    'insert into memberships(tenant_id,user_id,role_id) values($1,$2,$3) on conflict(tenant_id,user_id) do update set role_id=excluded.role_id',
    [tenant.id, user.id, await roleId('super_admin')],
  );
  return user.id;
}

/**
 * Gives a demo business a working AI receptionist: approved knowledge, FAQs and a published configuration.
 * Idempotent, so it also backfills businesses seeded before this step existed.
 */
async function seedAiSetup(tenantId, b) {
  const services = b.services
    .map(([name, price, duration]) => `${name}: ${price ? `₹${price / 100}` : 'free'}, ${duration} minutes`)
    .join('; ');
  if (!(await q("select 1 from knowledge_sources where tenant_id=$1 and status='approved'", [tenantId])).rowCount) {
    const source = (
      await q(
        "insert into knowledge_sources(tenant_id,source_type,title,status,approved_at) values($1,'manual',$2,'approved',now()) returning id",
        [tenantId, `About ${b.name}`],
      )
    ).rows[0].id;
    const chunks = [
      `${b.name} is located in ${b.city}. We are open Monday to Saturday from 9:00 to 18:00 and closed on Sundays.`,
      `Services and prices: ${services}.`,
      'Free parking is available for customers. We accept UPI, cards and cash. Please arrive 10 minutes before your appointment.',
      'Cancellations are free up to 24 hours before the appointment. Late cancellations may be charged 50% of the service price.',
    ];
    for (const [ordinal, content] of chunks.entries())
      await q('insert into knowledge_chunks(tenant_id,source_id,ordinal,content,citation) values($1,$2,$3,$4,$5)', [
        tenantId,
        source,
        ordinal,
        content,
        `About ${b.name}#${ordinal + 1}`,
      ]);
  }
  if (!(await q('select 1 from business_faqs where tenant_id=$1', [tenantId])).rowCount)
    for (const [question, answer] of [
      ['Do you have parking?', 'Yes, free parking is available for customers.'],
      ['Which payment methods do you accept?', 'UPI, credit and debit cards, and cash.'],
      ['What is your cancellation policy?', 'Free cancellation up to 24 hours before your appointment.'],
    ])
      await q('insert into business_faqs(tenant_id,question,answer) values($1,$2,$3)', [tenantId, question, answer]);

  const employee = (
    await q('select id,status,active_version_id from ai_employees where tenant_id=$1 order by created_at limit 1', [tenantId])
  ).rows[0];
  if (employee && !employee.active_version_id && employee.status === 'active') {
    const version = (
      await q(
        `insert into ai_employee_versions(employee_id,version,status,persona,tone,response_style,languages,welcome_message,instructions,escalation_rules,allowed_tools,published_at)
         values($1,1,'published',$2,'Warm and professional','Short, clear answers',$3,$4,$5,'{}'::jsonb,$6,now()) returning id`,
        [
          employee.id,
          `You are Ava, the friendly front-desk assistant at ${b.name}.`,
          ['en', 'hi'],
          `Hi! Welcome to ${b.name}. How can I help you today?`,
          'Answer questions using the business information and knowledge base, help customers book appointments, and hand over to a team member when asked or when unsure.',
          [
            'get_business_info',
            'search_knowledge',
            'check_availability',
            'book_appointment',
            'find_my_appointments',
            'verify_customer',
            'cancel_appointment',
            'reschedule_appointment',
            'handover_to_human',
          ],
        ],
      )
    ).rows[0].id;
    await q('update ai_employees set active_version_id=$1 where id=$2', [version, employee.id]);
  }
}

async function seedBusiness(b, index, platformUserId) {
  console.log(`[seed] ${index + 1}/${SEED_BUSINESSES.length}: ${b.name}`);
  const existing = (await q('select id from tenants where slug=$1', [b.slug])).rows[0];
  if (existing) {
    await seedAiSetup(existing.id, b);
    console.log(`[seed] ${b.name}: already exists, setup checked`);
    return { name: b.name, skipped: true };
  }
  const created = ago(b.age, int(1, 12));
  const category = (await q('select id from business_categories where code=$1', [b.category])).rows[0]?.id ?? null;
  const tenantId = (
    await q(
      "insert into tenants(name,slug,status,business_category_id,created_at,updated_at) values($1,$2,'active',$3,$4,$4) returning id",
      [b.name, b.slug, category, created],
    )
  ).rows[0].id;

  // Owner account
  const ownerName = `${pick(FIRST)} ${pick(LAST)}`;
  const ownerEmail = `owner@${b.slug.replace(/^demo-/, '')}.test`;
  const owner = await upsertUser(ownerEmail, DEMO.businessPassword, ownerName, `+9198${String(10000000 + index * 7919).slice(0, 8)}`);
  await q('insert into memberships(tenant_id,user_id,role_id,created_at) values($1,$2,$3,$4) on conflict do nothing', [
    tenantId,
    owner.id,
    await roleId('admin'),
    created,
  ]);
  await q('insert into business_locations(tenant_id,name,address,timezone,created_at) values($1,$2,$3,$4,$5)', [
    tenantId,
    'Main branch',
    `${int(1, 200)} MG Road, ${b.city}`,
    'Asia/Kolkata',
    created,
  ]);
  await q('insert into onboarding_records(tenant_id,status,created_at,updated_at) values($1,$2,$3,$3) on conflict do nothing', [
    tenantId,
    b.age > 10 ? 'completed' : 'draft',
    created,
  ]);
  await q('insert into entitlements(tenant_id,created_at) values($1,$2)', [tenantId, created]);
  for (let weekday = 0; weekday < 7; weekday++)
    await q('insert into business_hours(tenant_id,weekday,is_closed,open_time,close_time) values($1,$2,$3,$4,$5) on conflict do nothing', [
      tenantId,
      weekday,
      weekday === 0,
      weekday === 0 ? null : '09:00',
      weekday === 0 ? null : '18:00',
    ]);

  // Plan, invoices
  if (b.plan) {
    const plan = (await q('select id,monthly_minor,currency from plans where code=$1', [b.plan])).rows[0];
    await q("insert into subscriptions(tenant_id,plan_id,status,started_at,renews_at) values($1,$2,'active',$3,now()+interval '12 days')", [
      tenantId,
      plan.id,
      created,
    ]);
    const months = Math.max(1, Math.ceil(b.age / 30));
    for (let m = 0; m < months; m++)
      await q('insert into invoices(tenant_id,plan_id,amount_minor,currency,created_at) values($1,$2,$3,$4,$5)', [
        tenantId,
        plan.id,
        plan.monthly_minor,
        plan.currency,
        ago(b.age - m * 30),
      ]);
  }

  // Services and staff
  const serviceIds = [];
  for (const [name, price, duration] of b.services)
    serviceIds.push(
      (
        await q(
          "insert into services(tenant_id,name,price_minor,currency,duration_min,buffer_min,active) values($1,$2,$3,'INR',$4,0,true) returning id",
          [tenantId, name, price, duration],
        )
      ).rows[0].id,
    );
  const staffIds = [];
  for (let s = 0; s < 2; s++)
    staffIds.push(
      (
        await q('insert into staff_profiles(tenant_id,display_name,designation,active,created_at) values($1,$2,$3,true,$4) returning id', [
          tenantId,
          `${pick(FIRST)} ${pick(LAST)}`,
          s === 0 ? 'Senior specialist' : 'Associate',
          created,
        ])
      ).rows[0].id,
    );

  // AI employee
  const aiStatus = b.age > 10 ? 'active' : 'not_configured';
  await q('insert into ai_employees(tenant_id,name,type,status,public_chat_enabled,created_at) values($1,$2,$3,$4,true,$5)', [
    tenantId,
    'Orbin Receptionist',
    'receptionist',
    aiStatus,
    created,
  ]);

  // Customers, conversations, leads, appointments
  const scale = Math.max(3, Math.round(b.age / 3));
  const customerIds = [];
  const usedNames = new Set();
  for (let c = 0; c < scale; c++) {
    let name;
    do name = `${pick(FIRST)} ${pick(LAST)}`;
    while (usedNames.has(name));
    usedNames.add(name);
    const at = ago(int(0, b.age), int(0, 23));
    customerIds.push(
      (
        await q('insert into customers(tenant_id,name,email,phone,created_at,updated_at) values($1,$2,$3,$4,$5,$5) returning id', [
          tenantId,
          name,
          `${name.toLowerCase().replace(/\s+/g, '.')}@example.com`,
          `+9197${String(int(10000000, 99999999))}`,
          at,
        ])
      ).rows[0].id,
    );
  }

  for (let c = 0; c < Math.round(scale * 1.2); c++) {
    const at = ago(int(0, b.age), int(0, 23));
    const status = pick(['ai_handling', 'ai_handling', 'ai_handling', 'human_handover', 'closed']);
    const conv = (
      await q(
        "insert into conversations(tenant_id,customer_id,channel,status,created_at,updated_at) values($1,$2,'web_chat',$3,$4,$4) returning id",
        [tenantId, pick(customerIds), status, at],
      )
    ).rows[0].id;
    const turns = int(1, 3);
    for (let t = 0; t < turns; t++) {
      const [question, answer] = pick(CUSTOMER_QUESTIONS);
      const when = new Date(at.getTime() + t * 120000);
      await q("insert into messages(tenant_id,conversation_id,role,text,created_at) values($1,$2,'customer',$3,$4)", [
        tenantId,
        conv,
        question,
        when,
      ]);
      await q('insert into messages(tenant_id,conversation_id,role,text,created_at) values($1,$2,$3,$4,$5)', [
        tenantId,
        conv,
        status === 'human_handover' && t === turns - 1 ? 'staff' : 'ai',
        answer,
        new Date(when.getTime() + 15000),
      ]);
    }
    await q("insert into usage_events(tenant_id,event_type,quantity,created_at) values($1,'ai_test_run',$2,$3)", [tenantId, turns, at]);
  }

  for (let l = 0; l < Math.round(scale / 2); l++)
    await q('insert into leads(tenant_id,customer_id,stage,source,request,created_at) values($1,$2,$3,$4,$5,$6)', [
      tenantId,
      pick(customerIds),
      pick(['new', 'new', 'contacted', 'qualified', 'won', 'lost']),
      pick(['web_chat', 'phone', 'walk_in', 'referral']),
      pick(['Wants a price quote', 'Asked about weekend availability', 'Interested in a package', 'Follow up next week']),
      ago(int(0, b.age)),
    ]);

  // Appointments: one-hour slots that never overlap, half in the past, half upcoming.
  const apptCount = Math.round(scale * 0.8);
  for (let a = 0; a < apptCount; a++) {
    const past = a < apptCount / 2;
    const dayOffset = past ? -Math.floor((a * b.age) / apptCount) - 1 : Math.floor(a / 3) + 1;
    const start = new Date(
      Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + dayOffset, 4 + (a % 3) * 2, 30),
    );
    const serviceIndex = a % serviceIds.length;
    const duration = b.services[serviceIndex][2];
    const status = past
      ? pick(['completed', 'completed', 'completed', 'cancelled', 'no_show'])
      : pick(['confirmed', 'confirmed', 'requested']);
    await q(
      'insert into appointments(tenant_id,customer_id,service_id,staff_id,starts_at,ends_at,status,created_at) values($1,$2,$3,$4,$5,$6,$7,$8)',
      [
        tenantId,
        pick(customerIds),
        serviceIds[serviceIndex],
        staffIds[a % staffIds.length],
        start,
        new Date(start.getTime() + duration * 60000),
        status,
        past ? new Date(start.getTime() - int(1, 5) * DAY) : ago(int(0, Math.min(5, b.age))),
      ],
    );
  }

  await q(
    "insert into audit_logs(tenant_id,actor_id,action,entity_type,entity_id,created_at) values($1,$2,'auth.register','tenant',$1,$3)",
    [tenantId, owner.id, created],
  );

  await seedAiSetup(tenantId, b);

  if (b.suspended) {
    await q("update tenants set status='suspended',updated_at=now() where id=$1", [tenantId]);
    await q(
      "insert into platform_audit_logs(actor_id,action,entity_type,entity_id,metadata) values($1,'platform.tenant.suspend','tenant',$2,$3)",
      [platformUserId, tenantId, JSON.stringify({ status: 'suspended', reason: 'Demo: unpaid invoice' })],
    );
  }
  console.log(`[seed] ${b.name}: complete`);
  return { name: b.name, owner: ownerEmail, skipped: false };
}

try {
  await q('begin');
  // Trusted system context: lets this script write across tenants under forced RLS (same mechanism as the API's system paths).
  await q("select set_config('app.rls_bypass','on',true)");
  const platformUserId = await seedPlatformOwner();
  const results = [];
  for (const [i, b] of SEED_BUSINESSES.entries()) results.push(await seedBusiness(b, i, platformUserId));
  await q('commit');

  console.log('\nDemo data ready.\n');
  console.log('Platform owner (ORBIN admin dashboard)');
  console.log(`  email:    ${DEMO.platform.email}`);
  console.log(`  password: ${DEMO.platform.password}`);
  console.log(`Business owners (password ${DEMO.businessPassword})`);
  for (const r of results) console.log(`  ${r.skipped ? '(exists) ' : ''}${r.name}${r.owner ? `  ${r.owner}` : ''}`);
  console.log('');
} catch (error) {
  await q('rollback').catch(() => undefined);
  console.error('Seeding failed:', error.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
