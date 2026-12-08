/** Tools an AI employee can be allowed to use (validated by the configuration API, implemented in tools.ts). */
export const AI_TOOL_NAMES = [
  'get_business_info',
  'search_knowledge',
  'check_availability',
  'book_appointment',
  'find_my_appointments',
  'verify_customer',
  'cancel_appointment',
  'reschedule_appointment',
  'handover_to_human',
] as const;
export type AiToolName = (typeof AI_TOOL_NAMES)[number];

export function isAiToolName(value: unknown): value is AiToolName {
  return typeof value === 'string' && (AI_TOOL_NAMES as readonly string[]).includes(value);
}
