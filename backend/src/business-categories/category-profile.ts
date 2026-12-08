import { BadRequestException } from '@nestjs/common';

/** Topics the AI receptionist refuses for businesses of a category (business_categories.ai_guardrails). */
export const AI_GUARDRAILS = ['medical_advice', 'legal_financial_advice'] as const;
export type AiGuardrail = (typeof AI_GUARDRAILS)[number];

export type StarterService = {
  name: string;
  description?: string;
  durationMin: number;
  bufferMin: number;
  priceMinor: number;
  currency: string;
};
export type StarterFaq = { question: string; answer: string };
export type StarterPolicy = { type: string; body: string };
export type StarterKit = { services: StarterService[]; faqs: StarterFaq[]; policies: StarterPolicy[] };

/** Template used when a category has no questionnaire of its own. */
export const DEFAULT_QUESTIONNAIRE = 'business_setup';

function bad(message: string): never {
  throw new BadRequestException({ code: 'VALIDATION_ERROR', message });
}

function str(value: unknown, field: string, max: number, required = true): string | undefined {
  if (value === undefined || value === null || value === '') {
    if (required) bad(`${field} is required`);
    return undefined;
  }
  if (typeof value !== 'string' || !value.trim()) bad(`${field} must be a non-empty string`);
  if (value.trim().length > max) bad(`${field} must be at most ${max} characters`);
  return value.trim();
}

function int(value: unknown, field: string, min: number, max: number, fallback?: number): number {
  if ((value === undefined || value === null) && fallback !== undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) bad(`${field} must be an integer between ${min} and ${max}`);
  return n;
}

function list(value: unknown, field: string, max: number): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) bad(`${field} must be an array`);
  if (value.length > max) bad(`${field} may have at most ${max} items`);
  return value;
}

function unique<T>(items: T[], key: (t: T) => string, field: string) {
  const seen = new Set<string>();
  for (const item of items) {
    const k = key(item).toLowerCase();
    if (seen.has(k)) bad(`${field} contains a duplicate: ${key(item)}`);
    seen.add(k);
  }
  return items;
}

/** Validates and normalises a starter kit (the same limits the tenant endpoints apply when items are added). */
export function parseStarterKit(input: unknown): StarterKit {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) bad('starterKit must be an object');
  const kit = input as Record<string, unknown>;
  const services = list(kit.services, 'starterKit.services', 30).map((raw, i) => {
    const s = (raw ?? {}) as Record<string, unknown>;
    const f = `starterKit.services[${i}]`;
    const currency = (str(s.currency, `${f}.currency`, 3, false) ?? 'INR').toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) bad(`${f}.currency must be an ISO-4217 code`);
    const description = str(s.description, `${f}.description`, 2000, false);
    return {
      name: str(s.name, `${f}.name`, 200)!,
      ...(description ? { description } : {}),
      durationMin: int(s.durationMin, `${f}.durationMin`, 5, 1440),
      bufferMin: int(s.bufferMin, `${f}.bufferMin`, 0, 1440, 0),
      priceMinor: int(s.priceMinor, `${f}.priceMinor`, 0, 1_000_000_000, 0),
      currency,
    };
  });
  const faqs = list(kit.faqs, 'starterKit.faqs', 50).map((raw, i) => {
    const q = (raw ?? {}) as Record<string, unknown>;
    return {
      question: str(q.question, `starterKit.faqs[${i}].question`, 1000)!,
      answer: str(q.answer, `starterKit.faqs[${i}].answer`, 5000)!,
    };
  });
  const policies = list(kit.policies, 'starterKit.policies', 20).map((raw, i) => {
    const p = (raw ?? {}) as Record<string, unknown>;
    const type = str(p.type, `starterKit.policies[${i}].type`, 64)!;
    if (!/^[a-z][a-z0-9_]{1,63}$/.test(type)) bad(`starterKit.policies[${i}].type must be a lower-case identifier`);
    return { type, body: str(p.body, `starterKit.policies[${i}].body`, 20000)! };
  });
  return {
    services: unique(services, (s) => s.name, 'starterKit.services'),
    faqs: unique(faqs, (f) => f.question, 'starterKit.faqs'),
    policies: unique(policies, (p) => p.type, 'starterKit.policies'),
  };
}

export function parseGuardrails(input: unknown): AiGuardrail[] {
  if (!Array.isArray(input)) bad('aiGuardrails must be an array');
  const out = [...new Set(input)];
  for (const g of out) if (!AI_GUARDRAILS.includes(g as AiGuardrail)) bad(`aiGuardrails may only contain ${AI_GUARDRAILS.join(', ')}`);
  return out as AiGuardrail[];
}

/** Stored kits come from the database; tolerate a missing or partial object. */
export function storedStarterKit(value: unknown): StarterKit {
  const kit = (value && typeof value === 'object' ? value : {}) as Partial<StarterKit>;
  return { services: kit.services ?? [], faqs: kit.faqs ?? [], policies: kit.policies ?? [] };
}
