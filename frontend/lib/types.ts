// Shapes returned by the ORBIN backend (snake_case columns come straight from PostgreSQL rows).

export type Me = {
  id: string;
  email: string;
  display_name: string | null;
  phone: string | null;
  email_verified_at: string | null;
  status: string;
  tenantId: string;
  role: string;
  permissions: string[];
};

export type Session = { id: string; family_id: string; tenant_id: string | null; created_at: string; expires_at: string; revoked_at: string | null };

export type BusinessCategory = { code: string; label: string; description: string | null };

export type Tenant = {
  id: string;
  name: string;
  slug: string;
  status: string;
  business_category_id: string | null;
  business_category: string | null;
  business_category_label?: string | null;
  address: string | null;
  timezone: string | null;
};

export type Onboarding = {
  status: string;
  checklist: { profile: boolean; services: boolean; faqs: boolean; hours: boolean; appointmentSettings: boolean; aiEmployee: boolean };
  completed: number;
  total: number;
};

export type Service = {
  id: string;
  name: string;
  description: string | null;
  price_minor: number;
  currency: string;
  duration_min: number;
  buffer_min: number;
  active: boolean;
  created_at: string;
};

export type Faq = { id: string; question: string; answer: string; active: boolean; created_at: string };
export type Policy = { id: string; policy_type: string; body: string; version: number; created_at: string };
export type BusinessHour = { weekday: number; is_closed: boolean; open_time: string | null; close_time: string | null };
export type Holiday = { id: string; holiday_date: string; name: string };

export type StaffMember = {
  id: string;
  user_id: string | null;
  display_name: string;
  designation: string | null;
  email: string | null;
  active: boolean;
  created_at: string;
};
export type StaffAvailability = { staff_id: string; weekday: number; start_time: string; end_time: string };
export type StaffTimeOff = { id: string; staff_id: string; starts_at: string; ends_at: string; reason: string | null };
export type Invitation = { id: string; email: string; role_code: string; expires_at: string; invitationToken?: string };

export type AiEmployeeStatus = 'not_configured' | 'ready_for_testing' | 'active' | 'paused' | 'inactive' | string;
export type AiEmployee = {
  id: string;
  name: string;
  type: string;
  status: AiEmployeeStatus;
  created_at: string;
  active_version_id: string | null;
  public_chat_enabled: boolean;
};
export type AiEmployeeDetail = AiEmployee & {
  active_version: number | null;
  latest_version: number | null;
  persona: string | null;
  tone: string | null;
  response_style: string | null;
  languages: string[] | null;
  welcome_message: string | null;
  instructions: string | null;
  escalation_rules: Record<string, unknown> | null;
  allowed_tools: string[] | null;
};
export type AiVersion = {
  id: string;
  version: number;
  status: string;
  persona: string | null;
  tone: string | null;
  response_style: string | null;
  languages: string[] | null;
  welcome_message: string | null;
  instructions: string | null;
  escalation_rules: Record<string, unknown> | null;
  allowed_tools: string[] | null;
};
export type AiProgress = {
  totalSteps: number;
  completedSteps: number;
  percentage: number;
  missingFields: string[];
  canTest: boolean;
  canActivate: boolean;
};
export type AiTestReply = {
  text: string;
  language?: string;
  citations?: { sourceId?: string; label?: string; excerpt?: string }[];
  toolCalls?: { name: string; arguments?: unknown; ok: boolean; error?: string }[];
  [key: string]: unknown;
};

export type KnowledgeSource = {
  id: string;
  source_type: string;
  title: string;
  status: string;
  approved_at: string | null;
  created_at: string;
  chunk_count: number;
};
export type KnowledgeHit = { id: string; source_id: string; content: string; citation: string | null; rank: number };

export type Customer = {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  assigned_to: string | null;
  /** Tag names, sorted. */
  tags?: string[];
  created_at: string;
  updated_at: string;
};
export type CustomerTag = { id: string; name: string; customers: number };
export type CustomerNote = { id: string; customer_id: string; author_id: string; body: string; created_at: string };
export type CustomerConsent = { id: string; consent_type: string; granted: boolean; source: string; created_at: string };
export type CustomerCallback = {
  id: string;
  scheduled_at: string;
  channel: 'phone' | 'email' | 'whatsapp' | 'web_chat';
  notes: string | null;
  status: string;
  requested_by: string;
  created_at: string;
};

/** A lead stage; the list of stages comes from GET /meta/options (useOptions). */
export type LeadStage = string;
export type Lead = {
  id: string;
  customer_id: string | null;
  stage: LeadStage;
  source: string | null;
  request: string | null;
  assigned_to: string | null;
  created_at: string;
};

export type Conversation = {
  id: string;
  customer_id: string | null;
  channel: string;
  status: 'ai_handling' | 'human_handover' | 'closed' | string;
  assigned_to: string | null;
  created_at: string;
  updated_at: string;
};
export type Message = { id: string; role: 'user' | 'assistant' | 'staff' | 'system' | string; text: string; citations: unknown; created_at: string };

export type AppointmentStatus = 'requested' | 'confirmed' | 'completed' | 'cancelled' | 'no_show' | 'expired';
export type Appointment = {
  id: string;
  customer_id: string | null;
  service_id: string | null;
  staff_id: string | null;
  starts_at: string;
  ends_at: string;
  status: AppointmentStatus;
  notes: string | null;
  created_at: string;
};
export type AppointmentEvent = { id: string; actor: string; event_type: string; metadata: Record<string, unknown>; created_at: string };
export type AppointmentReminder = { id: string; channel: string; remind_at: string; status: string; created_at: string };
export type AppointmentSettings = { tenant_id: string; enabled: boolean; slot_step_min: number; advance_booking_days: number; confirm_mode: 'auto' | 'manual' };
export type Slot = { startsAt: string; endsAt: string; staffId: string | null; timezone: string };

/** An option of a fixed backend list (GET /meta/options). */
export type MetaOption = { value: string; label: string; description?: string };
export type MetaOptions = {
  leadStages: MetaOption[];
  appointmentStatuses: MetaOption[];
  appointmentCreateStatuses: string[];
  appointmentOpenStatuses: string[];
  reminderChannels: MetaOption[];
  taskStatuses: MetaOption[];
  taskTransitions: Record<string, string[]>;
  taskPriorities: MetaOption[];
  inviteRoles: (MetaOption & { adminOnly?: boolean })[];
  appointmentTransitions: Record<string, AppointmentStatus[]>;
  knowledgeSourceTypes: MetaOption[];
  callbackChannels: MetaOption[];
  consentTypes: MetaOption[];
  policyTypes: MetaOption[];
  aiEmployeeTypes: MetaOption[];
  aiTools: MetaOption[];
  integrationChannels: (MetaOption & { providers: (MetaOption & { simulated: boolean })[] })[];
  questionTypes: MetaOption[];
  questionMappings: MetaOption[];
};

export type Overview = {
  from: string | null;
  to: string | null;
  conversations: number;
  handovers: number;
  leads: number;
  customers: number;
  appointments: { status: string; count: number }[];
};
export type TrendPoint = { day: string; conversations: number; leads: number; appointments: number };

export type Integration = {
  id: string;
  channel: 'phone' | 'whatsapp' | 'calendar' | 'payments' | string;
  provider: string;
  status: 'disabled' | 'configured' | 'active' | string;
  config: Record<string, unknown>;
  last_error: string | null;
  last_checked_at: string | null;
  updated_at: string;
};

export type Plan = { code: string; name: string; monthly_minor: number; currency: string };
export type Subscription = {
  tenant_id: string;
  plan_code: string;
  plan_name: string;
  monthly_minor: number;
  currency: string;
  status: string;
  renews_at: string | null;
} | null;
export type UsageLimit = { metric: string; limit_value: number; used: number; remaining: number; period_start: string };
export type UsageRow = { event_type: string; quantity: number; events: number; last_event_at: string };
export type Invoice = {
  id: string;
  amount_minor: number;
  currency: string;
  status: string;
  created_at: string;
  refunded_at: string | null;
  refund_amount_minor: number | null;
};

export type Notification = { id: string; type?: string; title?: string; body?: string; payload?: Record<string, unknown>; read_at: string | null; created_at: string; [key: string]: unknown };
export type AuditLog = { id: string; actor_id: string | null; action: string; entity_type: string | null; entity_id: string | null; metadata: Record<string, unknown> | null; created_at: string };

export type QuestionnaireQuestion = {
  key: string;
  required?: boolean;
  label?: string;
  type?: string;
  options?: (string | { value: string; label?: string })[];
  help?: string;
  when?: { key: string; equals?: unknown; in?: unknown[] };
};
export type QuestionnaireSection = { key?: string; title?: string; repeatable?: boolean; maxItems?: number; questions?: QuestionnaireQuestion[] };
export type QuestionnaireProgress = {
  totalQuestions: number;
  requiredQuestions: number;
  completedRequired: number;
  percentage: number;
  missing: string[];
  revision: number;
  status: string;
};
export type QuestionnaireRoot = {
  code: string;
  name: string;
  version_id: string;
  version: number;
  status: string;
  sections: QuestionnaireSection[];
  progress: QuestionnaireProgress;
  answers: { answers: Record<string, unknown>; revision: number; status: string } | null;
};

export type PrivacyRequest = {
  id: string;
  tenant_id: string;
  request_type: 'export' | 'deletion';
  status: string;
  reason?: string | null;
  export_records?: number | null;
  export_error?: string | null;
  expires_at?: string | null;
  created_at: string;
  updated_at?: string;
};
export type PlatformTenant = {
  id: string;
  name: string;
  slug: string;
  status: string;
  created_at: string;
  category?: string | null;
  owner_email?: string | null;
  plan_code?: string | null;
  plan_name?: string | null;
  subscription_status?: string | null;
  users?: number;
  customers?: number;
  conversations?: number;
  appointments?: number;
  last_activity_at?: string | null;
};
export type PlatformUsage = {
  users: number;
  conversations: number;
  appointments: number;
  customers: number;
  leads: number;
  messages: number;
  knowledge_sources: number;
  usage: number;
};
export type PlatformTenantDetail = {
  id: string;
  name: string;
  slug: string;
  status: string;
  created_at: string;
  updated_at: string | null;
  category: string | null;
  category_code: string | null;
  address: string | null;
  timezone: string | null;
  onboarding_status: string | null;
  plan_code: string | null;
  plan_name: string | null;
  monthly_minor: number | null;
  currency: string | null;
  subscription_status: string | null;
  renews_at: string | null;
  members: { id: string; email: string; display_name: string | null; phone: string | null; email_verified_at: string | null; status: string; role: string; joined_at: string }[];
  aiEmployees: { id: string; name: string; type: string; status: string; public_chat_enabled: boolean; created_at: string }[];
  usage: PlatformUsage;
  recentAudit: AuditLog[];
  invoices: { id: string; amount_minor: number; currency: string; status: string; created_at: string; refund_amount_minor: number | null }[];
};
export type PlatformOverview = {
  tenants: number;
  active_tenants: number;
  suspended_tenants: number;
  new_tenants_30d: number;
  users: number;
  customers: number;
  conversations: number;
  conversations_30d: number;
  messages_30d: number;
  appointments: number;
  appointments_30d: number;
  active_ai_employees: number;
  paying_tenants: number;
  mrr_minor: number;
  revenue_minor: number;
  currency: string;
  signups: { day: string; signups: number }[];
  byCategory: { label: string; count: number }[];
  byPlan: { label: string; count: number }[];
  recentTenants: { id: string; name: string; status: string; created_at: string }[];
};
export type PlatformAuditLog = {
  id: string;
  actor_id: string | null;
  actor_email: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  entity_name: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
};
/** Topics the AI refuses for a category (backend business-categories/category-profile.ts). */
export const AI_GUARDRAIL_OPTIONS = [
  { value: 'medical_advice', label: 'No medical advice', description: 'Questions about symptoms, medicines or treatment get a fixed administrative reply.' },
  { value: 'legal_financial_advice', label: 'No legal or financial advice', description: 'The AI offers a consultation instead of answering legal, tax or financial questions.' },
] as const;
export type StarterService = { name: string; description?: string; durationMin: number; bufferMin: number; priceMinor: number; currency: string };
export type StarterFaq = { question: string; answer: string };
export type StarterPolicy = { type: string; body: string };
export type StarterKit = { services: StarterService[]; faqs: StarterFaq[]; policies: StarterPolicy[] };
export type TenantStarterKit = {
  categoryCode: string | null;
  categoryLabel: string | null;
  services: (StarterService & { added: boolean })[];
  faqs: (StarterFaq & { added: boolean })[];
  policies: (StarterPolicy & { added: boolean })[];
};
export type PlatformCategory = {
  id: string;
  code: string;
  label: string;
  description: string | null;
  active: boolean;
  sort_order: number;
  questionnaire_code: string | null;
  ai_guardrails: string[];
  ai_instructions: string | null;
  starter_kit: Partial<StarterKit>;
  created_at: string;
  updated_at: string | null;
};
export type QuestionnaireTemplate = { id: string; code: string; name: string; published_version: number | null; category_codes: string[] };
export type PlatformHealth = {
  status: string;
  uptimeSeconds: number;
  nodeVersion: string;
  memory: { rss: number; heapTotal: number; heapUsed: number; external: number };
  database: string;
  databaseLatencyMs: number;
  pool: Record<string, number>;
  timestamp: string;
};

export const PLATFORM_ROLES = ['super_admin', 'platform_admin', 'platform_support', 'platform_finance', 'platform_security'];

export type AgentTask = {
  id: string;
  employee_id: string;
  employee_name: string;
  title: string;
  description: string;
  priority: string;
  status: string;
  assigned_to: string | null;
  scheduled_at: string | null;
  deadline_at: string | null;
  attempt_count: number;
  max_attempts: number;
  failure_reason: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
};
export type AgentTaskDetail = AgentTask & {
  attempts: { id: string; attempt: number; status: string; error: string | null; started_at: string; finished_at: string | null }[];
  dependencies: { task_id: string; depends_on_task_id: string }[];
};
