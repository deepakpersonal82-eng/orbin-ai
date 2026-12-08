/**
 * The fixed vocabularies of the API: every value the backend validates against, with the label the web app shows.
 * Services validate with these lists and GET /meta/options serves them, so the UI never keeps its own copy.
 */
import { AI_TOOL_NAMES, type AiToolName } from '../ai-engine/tool-names';

export type Option<V extends string = string> = { value: V; label: string; description?: string };
const values = <V extends string>(options: readonly Option<V>[]) => options.map((o) => o.value);

export const LEAD_STAGE_OPTIONS = [
  { value: 'new', label: 'New' },
  { value: 'contacted', label: 'Contacted' },
  { value: 'qualified', label: 'Qualified' },
  { value: 'won', label: 'Won' },
  { value: 'lost', label: 'Lost' },
] as const satisfies readonly Option[];
export const LEAD_STAGES: string[] = values(LEAD_STAGE_OPTIONS);

export const APPOINTMENT_STATUS_OPTIONS = [
  { value: 'requested', label: 'Requested', description: 'Waiting for the business to confirm.' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'no_show', label: 'No show' },
  { value: 'expired', label: 'Expired' },
] as const satisfies readonly Option[];
export const APPOINTMENT_STATUSES: string[] = values(APPOINTMENT_STATUS_OPTIONS);
/** Statuses of an appointment that still holds its time slot (it can be confirmed, changed or reminded of). */
export const APPOINTMENT_OPEN_STATUSES = ['requested', 'confirmed'];
/** Statuses a new appointment may be created with. */
export const APPOINTMENT_CREATE_STATUSES = ['requested', 'confirmed'];
/** Allowed status changes; statuses without an entry are final. */
export const APPOINTMENT_TRANSITIONS: Record<string, string[]> = {
  requested: ['confirmed', 'cancelled', 'expired'],
  confirmed: ['completed', 'cancelled', 'no_show'],
};

export const REMINDER_CHANNEL_OPTIONS = [
  { value: 'email', label: 'Email' },
  { value: 'sms', label: 'SMS' },
  { value: 'whatsapp', label: 'WhatsApp' },
] as const satisfies readonly Option[];
export const REMINDER_CHANNELS: string[] = values(REMINDER_CHANNEL_OPTIONS);

/** Roles a workspace member can be invited with. `adminOnly`: only members with tenant.manage may grant it. */
export const INVITE_ROLE_OPTIONS: (Option & { adminOnly?: boolean })[] = [
  { value: 'admin', label: 'Admin', description: 'Full access, including billing and team.', adminOnly: true },
  { value: 'manager', label: 'Manager', description: 'Runs day-to-day operations.' },
  { value: 'receptionist', label: 'Receptionist', description: 'Handles customers, conversations and bookings.' },
  { value: 'staff', label: 'Staff', description: 'Sees their own schedule and appointments.' },
];
export const INVITE_ROLES: string[] = INVITE_ROLE_OPTIONS.map((o) => o.value);

export const TASK_STATUS_OPTIONS = [
  { value: 'pending', label: 'Pending' },
  { value: 'assigned', label: 'Assigned' },
  { value: 'running', label: 'Running' },
  { value: 'waiting_approval', label: 'Waiting for approval' },
  { value: 'completed', label: 'Completed' },
  { value: 'failed', label: 'Failed' },
  { value: 'cancelled', label: 'Cancelled' },
] as const satisfies readonly Option[];
export const TASK_STATUSES: string[] = values(TASK_STATUS_OPTIONS);
export const TASK_TRANSITIONS: Record<string, readonly string[]> = {
  pending: ['assigned', 'running', 'cancelled'],
  assigned: ['running', 'cancelled'],
  running: ['waiting_approval', 'completed', 'failed', 'cancelled'],
  waiting_approval: ['running', 'completed', 'failed', 'cancelled'],
  failed: ['pending', 'cancelled'],
  completed: [],
  cancelled: [],
};
export const TASK_PRIORITY_OPTIONS = [
  { value: 'low', label: 'Low' },
  { value: 'normal', label: 'Normal' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
] as const satisfies readonly Option[];
export const TASK_PRIORITIES: string[] = values(TASK_PRIORITY_OPTIONS);

export const KNOWLEDGE_SOURCE_TYPE_OPTIONS = [
  { value: 'faq', label: 'FAQ' },
  { value: 'policy', label: 'Policy' },
  { value: 'document', label: 'Document' },
  { value: 'manual', label: 'Manual' },
  { value: 'website', label: 'Website' },
] as const satisfies readonly Option[];
export const KNOWLEDGE_SOURCE_TYPES: string[] = values(KNOWLEDGE_SOURCE_TYPE_OPTIONS);

export const CALLBACK_CHANNEL_OPTIONS = [
  { value: 'phone', label: 'Phone' },
  { value: 'email', label: 'Email' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'web_chat', label: 'Web chat' },
] as const satisfies readonly Option[];
export const CALLBACK_CHANNELS: string[] = values(CALLBACK_CHANNEL_OPTIONS);

/** Suggested consent types; the API also accepts a custom type. */
export const CONSENT_TYPE_OPTIONS = [
  { value: 'marketing_email', label: 'Marketing email' },
  { value: 'marketing_sms', label: 'Marketing SMS' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'call_recording', label: 'Call recording' },
  { value: 'data_processing', label: 'Data processing' },
] as const satisfies readonly Option[];

/** Suggested policy types; any lower-case identifier is accepted. */
export const POLICY_TYPE_OPTIONS = [
  { value: 'cancellation', label: 'Cancellation' },
  { value: 'refund', label: 'Refund' },
  { value: 'privacy', label: 'Privacy' },
  { value: 'payment', label: 'Payment' },
  { value: 'late_arrival', label: 'Late arrival' },
] as const satisfies readonly Option[];

/** Staff-facing names of the AI tools (the model-facing descriptions live in ai-engine/tools.ts). */
export const AI_TOOL_OPTIONS: Option<AiToolName>[] = (
  [
    ['get_business_info', 'Business info', 'Hours, address, services and prices.'],
    ['search_knowledge', 'Search knowledge', 'Answers from your approved knowledge base.'],
    ['check_availability', 'Check availability', 'Finds free appointment times.'],
    ['book_appointment', 'Book appointments', 'Books a free time for the customer.'],
    ['find_my_appointments', 'Find appointments', "Lists the customer's upcoming appointments."],
    ['verify_customer', 'Verify customer', 'Emails a code to prove a returning customer owns the address.'],
    ['cancel_appointment', 'Cancel appointments', 'Cancels after the customer confirms.'],
    ['reschedule_appointment', 'Reschedule appointments', 'Moves an appointment after the customer confirms.'],
    ['handover_to_human', 'Hand over to staff', 'Passes the conversation to your team.'],
  ] as const
).map(([value, label, description]) => ({ value, label, description }));
// Every implemented tool must have a label, and only implemented tools may be listed.
if (AI_TOOL_OPTIONS.length !== AI_TOOL_NAMES.length || AI_TOOL_NAMES.some((n) => !AI_TOOL_OPTIONS.some((o) => o.value === n)))
  throw new Error('AI_TOOL_OPTIONS must list every AI tool exactly once');

export type IntegrationProvider = Option & { simulated: boolean };
export type IntegrationChannel = Option & { providers: IntegrationProvider[] };
export const INTEGRATION_CHANNELS: IntegrationChannel[] = [
  {
    value: 'phone',
    label: 'Phone',
    description: 'Voice calls and SMS for your AI receptionist.',
    providers: [
      { value: 'mock', label: 'Mock (testing)', simulated: true },
      { value: 'twilio', label: 'Twilio', simulated: false },
    ],
  },
  {
    value: 'whatsapp',
    label: 'WhatsApp',
    description: 'Answer customers on WhatsApp.',
    providers: [
      { value: 'mock', label: 'Mock (testing)', simulated: true },
      { value: 'whatsapp_cloud', label: 'WhatsApp Cloud API', simulated: false },
    ],
  },
  {
    value: 'calendar',
    label: 'Calendar',
    description: 'Sync appointments with an external calendar.',
    providers: [{ value: 'mock', label: 'Mock (testing)', simulated: true }],
  },
  {
    value: 'payments',
    label: 'Payments',
    description: 'Collect payments for bookings.',
    providers: [{ value: 'fake', label: 'Fake (testing)', simulated: true }],
  },
];

export function integrationProvider(channel: string, provider: string) {
  return INTEGRATION_CHANNELS.find((c) => c.value === channel)?.providers.find((p) => p.value === provider);
}

/** Questionnaire input types the web app renders (components/business/onboarding.tsx QuestionInput). */
export const QUESTION_TYPE_OPTIONS = [
  { value: 'text', label: 'Short text' },
  { value: 'textarea', label: 'Long text' },
  { value: 'select', label: 'Choice' },
  { value: 'boolean', label: 'Yes / no' },
  { value: 'number', label: 'Number' },
  { value: 'email', label: 'Email' },
  { value: 'url', label: 'Web address' },
  { value: 'date', label: 'Date' },
  { value: 'time', label: 'Time' },
] as const satisfies readonly Option[];

/** Business profile fields an approved questionnaire answer may be copied into. */
export const QUESTION_MAPPING_OPTIONS = [
  { value: 'tenant.name', label: 'Business name' },
  { value: 'location.address', label: 'Address' },
  { value: 'location.timezone', label: 'Time zone' },
] as const satisfies readonly Option[];

/** AI employee types come from the ai_employee_types table (only enabled ones are offered); see MetaController. */
export function metaOptions(aiEmployeeTypes: Option[]) {
  return {
    leadStages: LEAD_STAGE_OPTIONS,
    appointmentStatuses: APPOINTMENT_STATUS_OPTIONS,
    appointmentCreateStatuses: APPOINTMENT_CREATE_STATUSES,
    appointmentOpenStatuses: APPOINTMENT_OPEN_STATUSES,
    reminderChannels: REMINDER_CHANNEL_OPTIONS,
    taskStatuses: TASK_STATUS_OPTIONS,
    taskTransitions: TASK_TRANSITIONS,
    taskPriorities: TASK_PRIORITY_OPTIONS,
    inviteRoles: INVITE_ROLE_OPTIONS,
    appointmentTransitions: APPOINTMENT_TRANSITIONS,
    knowledgeSourceTypes: KNOWLEDGE_SOURCE_TYPE_OPTIONS,
    callbackChannels: CALLBACK_CHANNEL_OPTIONS,
    consentTypes: CONSENT_TYPE_OPTIONS,
    policyTypes: POLICY_TYPE_OPTIONS,
    aiEmployeeTypes,
    aiTools: AI_TOOL_OPTIONS,
    integrationChannels: INTEGRATION_CHANNELS,
    questionTypes: QUESTION_TYPE_OPTIONS,
    questionMappings: QUESTION_MAPPING_OPTIONS,
  };
}
