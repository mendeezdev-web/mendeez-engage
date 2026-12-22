// Shared types and the server environment (every secret comes from process.env via getEnv(); nothing is hard-coded).

export type Channel = 'whatsapp' | 'sms' | 'email' | 'push' | 'popup'
export type Purpose = 'marketing' | 'transactional'

export interface Env {
  // --- Supabase (the service-role key is read only in src/server/db/client.ts)
  SUPABASE_URL: string
  SUPABASE_JWT_SECRET: string
  // --- Shopify
  SHOPIFY_WEBHOOK_SECRET: string
  SHOPIFY_SHOP_DOMAIN: string
  SHOPIFY_ADMIN_TOKEN: string
  SHOPIFY_API_VERSION: string
  // --- OMS / GTECH
  OMS_BASE_URL: string
  OMS_API_KEY: string
  OMS_WEBHOOK_SECRET: string
  GTECH_BASE_URL: string
  GTECH_API_KEY: string
  // --- WhatsApp Cloud API
  WA_PHONE_NUMBER_ID: string
  WA_ACCESS_TOKEN: string
  WA_VERIFY_TOKEN: string
  WA_APP_SECRET: string
  WA_BUSINESS_ACCOUNT_ID: string
  WA_GRAPH_VERSION: string
  // --- SMS aggregator
  SMS_API_URL: string
  SMS_API_KEY: string
  SMS_SENDER_ID: string
  SMS_WEBHOOK_SECRET: string
  // --- Email
  EMAIL_PROVIDER: 'resend' | 'ses'
  EMAIL_FROM_DOMAIN: string
  RESEND_API_KEY: string
  RESEND_WEBHOOK_SECRET: string
  SES_ACCESS_KEY_ID: string
  SES_SECRET_ACCESS_KEY: string
  SES_REGION: string
  SES_WEBHOOK_TOKEN: string
  // --- Web push (FCM HTTP v1)
  FCM_PROJECT_ID: string
  FCM_CLIENT_EMAIL: string
  FCM_PRIVATE_KEY: string
  // --- App
  PUBLIC_BASE_URL: string
  LINK_SIGNING_SECRET: string
  ALERT_EMAIL: string
  /** Optional: existing chatbot that answers first and hands over to a person (receives inbound WhatsApp messages). */
  CHATBOT_FORWARD_URL?: string
  CHATBOT_FORWARD_SECRET?: string
  // --- Instagram DMs, Facebook Messenger and website live chat (reply-only inbox channels; every value optional)
  /** Any string you choose; paste it in the Meta webhook configuration (GET handshake of /api/webhooks/meta-social). */
  META_SOCIAL_VERIFY_TOKEN?: string
  META_PAGE_ID?: string
  /** Page access token: sends Messenger / Instagram replies and reads the sender's name. */
  META_PAGE_ACCESS_TOKEN?: string
  /** Meta app secret for X-Hub-Signature-256 (falls back to WA_APP_SECRET: often the same Meta app). */
  META_APP_SECRET?: string
  IG_BUSINESS_ACCOUNT_ID?: string
  /** 'true' switches the live-chat widget and its public endpoints on. */
  LIVECHAT_ENABLED?: string
  // --- Scheduling / queue worker
  /** Shared secret for /api/cron/* and /api/queue/drain (sent by pg_net as `Authorization: Bearer`). */
  CRON_SECRET: string
  /** Optional per-provider throughput overrides (messages per second), e.g. "whatsapp=40,sms=20,email=30,push=200". */
  PROVIDER_RATES: string
}

/** What travels through the pgmq `send` queue. The message row in Postgres is the source of truth. */
export interface SendJob {
  messageId: string
}
/** pgmq `journey_step` queue. */
export interface JourneyJob {
  enrollmentId: string
}
/** pgmq `webhook_retry` queue: OMS outbox rows and outgoing-webhook deliveries. */
export interface WebhookRetryJob {
  kind: 'oms' | 'outgoing'
  id: string
}
/** pgmq `dead_letter` queue. */
export interface DeadLetterJob {
  source: string
  body: unknown
  reason: string
  read_ct?: number
}

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json }
export type Dict = Record<string, unknown>

export interface CustomerRow {
  id: string
  name: string | null
  phone_e164: string | null
  email: string | null
  shopify_customer_id: string | null
  gtech_id: string | null
  city: string | null
  gender: string | null
  language: 'English' | 'Urdu'
  birthday: string | null
  signup_at: string
  total_orders: number
  total_spent: number
  last_order_at: string | null
  cod_refused: number
  cod_returned: number
  whatsapp_valid: boolean | null
  whatsapp_last_inbound_at: string | null
  custom: Dict
  merged_into: string | null
}

export interface MessageRow {
  id: string
  idempotency_key: string
  customer_id: string | null
  channel: Channel
  purpose: Purpose
  status: string
  campaign_id: string | null
  campaign_version_id: string | null
  journey_id: string | null
  journey_node_key: string | null
  enrollment_id: string | null
  order_id: string | null
  template_id: string | null
  purpose_tag: string | null
  to_address: string | null
  payload: Dict
  provider: string | null
  provider_message_id: string | null
  attempts: number
  apply_frequency_cap: boolean
  apply_quiet_hours: boolean
  smart_send: boolean
  fallback_to_sms: boolean
  fallback_of: string | null
  is_test: boolean
  parts: number
  not_before: string | null
  freq_slot_consumed: boolean
  created_at?: string
  queued_at?: string | null
  sent_at?: string | null
  /** Lease of the consumer that claimed the row (status 'sending'). */
  locked_until?: string | null
}
