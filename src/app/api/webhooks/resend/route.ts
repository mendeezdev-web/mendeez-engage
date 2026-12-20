import { processResend } from '../../_lib/handlers/providers'
import { safe } from '../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

export const POST = safe('webhooks/resend', processResend)
