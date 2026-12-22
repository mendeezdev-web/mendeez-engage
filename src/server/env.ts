import 'server-only'
// Validated, lazily-built server environment. All secrets come from process.env only (documented in .env.example).
// Nothing is validated at import time, so `next build` works without secrets; the first getEnv() call validates.
import { z } from 'zod'
import type { Env } from './types'

const str = (def = '') => z.string().default(def)

const schema = z.object({
  SUPABASE_URL: z.string().min(1, 'SUPABASE_URL is required'),
  SUPABASE_JWT_SECRET: str(),
  SHOPIFY_WEBHOOK_SECRET: str(),
  SHOPIFY_SHOP_DOMAIN: str(),
  SHOPIFY_ADMIN_TOKEN: str(),
  SHOPIFY_API_VERSION: str('2024-10'),
  OMS_BASE_URL: str(),
  OMS_API_KEY: str(),
  OMS_WEBHOOK_SECRET: str(),
  GTECH_BASE_URL: str(),
  GTECH_API_KEY: str(),
  WA_PHONE_NUMBER_ID: str(),
  WA_ACCESS_TOKEN: str(),
  WA_VERIFY_TOKEN: str(),
  WA_APP_SECRET: str(),
  WA_BUSINESS_ACCOUNT_ID: str(),
  WA_GRAPH_VERSION: str('v21.0'),
  SMS_API_URL: str(),
  SMS_API_KEY: str(),
  SMS_SENDER_ID: str('MENDEEZ'),
  SMS_WEBHOOK_SECRET: str(),
  EMAIL_PROVIDER: z.enum(['resend', 'ses']).default('resend'),
  EMAIL_FROM_DOMAIN: str(),
  RESEND_API_KEY: str(),
  RESEND_WEBHOOK_SECRET: str(),
  SES_ACCESS_KEY_ID: str(),
  SES_SECRET_ACCESS_KEY: str(),
  SES_REGION: str('ap-south-1'),
  SES_WEBHOOK_TOKEN: str(),
  FCM_PROJECT_ID: str(),
  FCM_CLIENT_EMAIL: str(),
  FCM_PRIVATE_KEY: str(),
  PUBLIC_BASE_URL: str('http://localhost:3000'),
  LINK_SIGNING_SECRET: str(),
  ALERT_EMAIL: str(),
  CHATBOT_FORWARD_URL: z.string().optional(),
  CHATBOT_FORWARD_SECRET: z.string().optional(),
  META_SOCIAL_VERIFY_TOKEN: z.string().optional(),
  META_PAGE_ID: z.string().optional(),
  META_PAGE_ACCESS_TOKEN: z.string().optional(),
  META_APP_SECRET: z.string().optional(),
  IG_BUSINESS_ACCOUNT_ID: z.string().optional(),
  LIVECHAT_ENABLED: z.string().optional(),
  CRON_SECRET: str(),
  PROVIDER_RATES: str(),
})

/** Pure parser (used by tests): treats empty strings as "not set". */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const cleaned: Record<string, string> = {}
  for (const [k, v] of Object.entries(source)) if (v !== undefined && v !== '') cleaned[k] = v
  if (!cleaned.SUPABASE_URL && cleaned.NEXT_PUBLIC_SUPABASE_URL) cleaned.SUPABASE_URL = cleaned.NEXT_PUBLIC_SUPABASE_URL
  const parsed = schema.safeParse(cleaned)
  if (!parsed.success) {
    throw new Error(`Invalid server environment: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
  }
  return parsed.data as Env
}

let cached: Env | null = null

/** The validated environment (built on first use, then cached for the life of the process). */
export function getEnv(): Env {
  cached ??= parseEnv(process.env)
  return cached
}

/** Tests only. */
export function resetEnvCache(): void {
  cached = null
}
