import { json, parseQuery } from '../../../_lib/http'
import { listCustomers, listQuery } from '@/server/admin/inbox'
import { inboxRoute } from '../_lib'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// One row per customer with a conversation: channels used, per-channel unread, last message, status, assignee. Sorted by last activity.
export const GET = inboxRoute('admin/inbox/customers:list', async ({ req, auth, me }) => {
  const q = parseQuery(req, listQuery)
  if (!q.ok) return q.res
  return json(await listCustomers(auth.db, q.data, me))
})
