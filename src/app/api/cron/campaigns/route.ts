import { cronRoute } from '../../_lib/cron'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Called by pg_cron through pg_net (see supabase/migrations/0011_cron.sql). Bearer CRON_SECRET.
export const POST = cronRoute('campaigns')
