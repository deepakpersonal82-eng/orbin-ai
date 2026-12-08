import { z } from 'zod';
const envBoolean = (fallback: boolean) =>
  z.preprocess((value) => {
    if (value === undefined || value === '') return fallback;
    if (typeof value === 'boolean') return value;
    const v = String(value).trim().toLowerCase();
    if (['true', '1', 'yes', 'on'].includes(v)) return true;
    if (['false', '0', 'no', 'off'].includes(v)) return false;
    return value;
  }, z.boolean());
const optionalUrl = z.preprocess((value) => (value === '' ? undefined : value), z.string().url().optional());
export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    API_PREFIX: z.string().default('api/v1'),
    DATABASE_URL: z.string().url(),
    DB_POOL_MAX: z.coerce.number().int().positive().max(100).default(10),
    DB_CONNECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
    DB_IDLE_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
    DB_MAX_USES: z.coerce.number().int().positive().default(0),
    DB_MAX_LIFETIME_SECONDS: z.coerce.number().int().positive().default(0),
    DB_STATEMENT_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
    DB_LOCK_TIMEOUT_MS: z.coerce.number().int().positive().default(3000),
    JWT_ACCESS_SECRET: z.string().min(32),
    JWT_ACCESS_TTL: z
      .string()
      .regex(/^\d+\s*[smhd]?$/i, 'JWT_ACCESS_TTL must look like 900, 15m, 1h or 1d')
      .default('15m'),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(15),
    WEBHOOK_SECRET: z.string().min(32).optional(),
    CREDENTIAL_ENCRYPTION_KEY: z.string().optional(),
    CORS_ORIGINS: z.string().default(''),
    TRUST_PROXY: envBoolean(false),
    COOKIE_SECURE: envBoolean(false),
    JOBS_ENABLED: envBoolean(true),
    JOB_CONCURRENCY: z.coerce.number().int().positive().max(50).default(2),
    JOB_SCHEMA: z.string().default('orbin_jobs'),
    LLM_PROVIDER: z.enum(['mock', 'openai-compatible']).default('mock'),
    LLM_API_KEY: z.string().optional(),
    LLM_BASE_URL: optionalUrl,
    LLM_MODEL: z.string().optional(),
    EMBEDDING_PROVIDER: z.enum(['mock', 'openai-compatible']).default('mock'),
    EMBEDDING_API_KEY: z.string().optional(),
    EMBEDDING_MODEL: z.string().optional(),
    EMBEDDING_DIMENSIONS: z.coerce.number().int().positive().max(4096).default(1536),
    AI_MAX_TOOL_ITERATIONS: z.coerce.number().int().positive().max(20).default(5),
    AI_MAX_CONTEXT_TOKENS: z.coerce.number().int().positive().default(8000),
    AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(1000),
    AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
    AI_MAX_CONCURRENT_REQUESTS: z.coerce.number().int().positive().default(5),
    // Extra attempts after a 429/5xx/network failure of the LLM provider (with a short backoff).
    AI_PROVIDER_RETRIES: z.coerce.number().int().min(0).max(3).default(1),
    TELEPHONY_PROVIDER: z.string().default('mock'),
    WHATSAPP_PROVIDER: z.string().default('mock'),
    STT_PROVIDER: z.string().default('mock'),
    TTS_PROVIDER: z.string().default('mock'),
    CALENDAR_PROVIDER: z.string().default('mock'),
    PAYMENT_PROVIDER: z.string().default('fake'),
    // mock: kept in memory (tests); log: logs recipient and subject only (development); smtp: real delivery.
    MAIL_PROVIDER: z.enum(['mock', 'log', 'smtp']).default('mock'),
    MAIL_FROM: z.string().optional(),
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    // Implicit TLS (usually port 465). Otherwise STARTTLS is used, and required unless SMTP_REQUIRE_TLS=false.
    SMTP_SECURE: envBoolean(false),
    SMTP_REQUIRE_TLS: envBoolean(true),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    SMTP_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
    // Base URL of the web app, used for links in emails (verification, password reset, invitations).
    APP_PUBLIC_URL: optionalUrl,
    // Key for the encrypted email payloads in the outbox; defaults to a key derived from JWT_ACCESS_SECRET.
    MAIL_ENCRYPTION_KEY: z.preprocess((value) => (value === '' ? undefined : value), z.string().min(32).optional()),
    STORAGE_PROVIDER: z.string().default('local'),
    STORAGE_ROOT: z.string().default('./storage'),
    MAX_UPLOAD_SIZE_MB: z.coerce.number().int().positive().max(200).default(20),
    PAGINATION_DEFAULT_LIMIT: z.coerce.number().int().positive().default(20),
    PAGINATION_MAX_LIMIT: z.coerce.number().int().positive().max(1000).default(100),
    SSE_HEARTBEAT_MS: z.coerce.number().int().positive().default(15000),
    SWAGGER_ENABLED: envBoolean(true),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    // Local development/tests only: return password-reset, email-verification and invitation tokens in API responses
    // (no mail is sent while MAIL_PROVIDER=mock). Anyone who knows an email address could then reset its password, so it
    // is opt-in and refused in production.
    EXPOSE_DEV_TOKENS: envBoolean(false),
    // Rate limits on authentication and public chat endpoints (see common/rate-limit). Only for local experiments.
    RATE_LIMIT_ENABLED: envBoolean(true),
  })
  .refine((env) => !(env.EXPOSE_DEV_TOKENS && env.NODE_ENV === 'production'), {
    message: 'EXPOSE_DEV_TOKENS must not be enabled when NODE_ENV=production',
    path: ['EXPOSE_DEV_TOKENS'],
  })
  // The mock LLM gives scripted answers: never serve them to real customers.
  .refine((env) => !(env.NODE_ENV === 'production' && env.LLM_PROVIDER === 'mock'), {
    message: 'LLM_PROVIDER=mock is not allowed when NODE_ENV=production; configure LLM_PROVIDER=openai-compatible',
    path: ['LLM_PROVIDER'],
  })
  .refine((env) => env.LLM_PROVIDER !== 'openai-compatible' || Boolean(env.LLM_API_KEY && env.LLM_BASE_URL && env.LLM_MODEL), {
    message: 'LLM_PROVIDER=openai-compatible requires LLM_API_KEY, LLM_BASE_URL and LLM_MODEL',
    path: ['LLM_PROVIDER'],
  })
  .refine((env) => env.EMBEDDING_PROVIDER !== 'openai-compatible' || Boolean(env.EMBEDDING_API_KEY && env.EMBEDDING_MODEL), {
    message: 'EMBEDDING_PROVIDER=openai-compatible requires EMBEDDING_API_KEY and EMBEDDING_MODEL',
    path: ['EMBEDDING_PROVIDER'],
  })
  // Without real email, users cannot verify their address, reset a password or accept an invitation.
  .refine((env) => !(env.NODE_ENV === 'production' && env.MAIL_PROVIDER !== 'smtp'), {
    message: 'MAIL_PROVIDER=smtp is required when NODE_ENV=production',
    path: ['MAIL_PROVIDER'],
  })
  .refine((env) => env.MAIL_PROVIDER !== 'smtp' || Boolean(env.SMTP_HOST && env.MAIL_FROM), {
    message: 'MAIL_PROVIDER=smtp requires SMTP_HOST and MAIL_FROM',
    path: ['MAIL_PROVIDER'],
  })
  .refine(
    (env) =>
      env.NODE_ENV !== 'production' ||
      [
        env.TELEPHONY_PROVIDER,
        env.WHATSAPP_PROVIDER,
        env.STT_PROVIDER,
        env.TTS_PROVIDER,
        env.CALENDAR_PROVIDER,
        env.PAYMENT_PROVIDER,
      ].every((provider) => !['mock', 'fake'].includes(provider.toLowerCase())),
    {
      message: 'Production cannot use mock or fake telephony, messaging, speech, calendar or payment providers',
      path: ['PAYMENT_PROVIDER'],
    },
  )
  .refine((env) => !(env.NODE_ENV === 'production' && !env.APP_PUBLIC_URL), {
    message: 'APP_PUBLIC_URL is required when NODE_ENV=production (links in emails)',
    path: ['APP_PUBLIC_URL'],
  });
export type AppEnv = z.infer<typeof envSchema>;
export function validateEnv(config: Record<string, unknown>): AppEnv {
  const result = envSchema.safeParse(config);
  if (!result.success) throw new Error(`Invalid environment: ${result.error.message}`);
  return result.data;
}
