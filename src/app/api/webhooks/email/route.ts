import { getEnv } from '@/server/env'
import { processResend, processSes } from '../../_lib/handlers/providers'
import { safe } from '../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

// Provider-neutral URL for email bounce / complaint / delivery webhooks: routed by EMAIL_PROVIDER
// (resend = Svix-signed events, ses = SNS notifications with ?token=SES_WEBHOOK_TOKEN).
// /api/webhooks/resend and /api/webhooks/ses stay available for providers configured with the provider-specific URL.
export const POST = safe('webhooks/email', (req) => (getEnv().EMAIL_PROVIDER === 'ses' ? processSes(req) : processResend(req)))
