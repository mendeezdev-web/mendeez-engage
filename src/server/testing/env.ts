import { parseEnv } from '../env'
import type { Env } from '../types'

/** A complete Env for tests (fake credentials, nothing real). */
export function testEnv(over: Record<string, string> = {}): Env {
  return parseEnv({
    SUPABASE_URL: 'http://supabase.test', SUPABASE_JWT_SECRET: 'jwt-secret', CRON_SECRET: 'cron-secret',
    SHOPIFY_WEBHOOK_SECRET: 'shopify-secret', WA_PHONE_NUMBER_ID: '123', WA_ACCESS_TOKEN: 'wa-token', WA_VERIFY_TOKEN: 'verify', WA_APP_SECRET: 'wa-app-secret',
    SMS_API_URL: 'http://sms.test/api', SMS_API_KEY: 'sms-key', OMS_BASE_URL: 'http://oms.test/api', OMS_API_KEY: 'oms-key', OMS_WEBHOOK_SECRET: 'oms-secret',
    RESEND_API_KEY: 're_test', PUBLIC_BASE_URL: 'https://engage.test', LINK_SIGNING_SECRET: 'link-secret',
    META_SOCIAL_VERIFY_TOKEN: 'meta-verify', META_APP_SECRET: 'meta-app-secret', META_PAGE_ACCESS_TOKEN: 'meta-page-token',
    ...over,
  })
}
