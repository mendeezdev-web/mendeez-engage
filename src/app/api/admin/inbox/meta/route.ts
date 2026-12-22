import { json } from '../../../_lib/http'
import { inboxMeta } from '@/server/admin/inbox'
import { inboxRoute } from '../_lib'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Channels (from the registry), team members to assign to, tags in use, approved WhatsApp templates usable outside the 24-hour window.
export const GET = inboxRoute('admin/inbox/meta', async ({ auth }) => json(await inboxMeta(auth.db, { id: auth.user.id, email: auth.user.email })))
