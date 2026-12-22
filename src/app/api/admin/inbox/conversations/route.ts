import { json, parseQuery } from '../../../_lib/http'
import { listQuery, queryConversations } from '@/server/admin/inbox'
import { inboxRoute } from '../_lib'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Flat list (one row per conversation): filter by channel, status, assignee, unread, tag, search. Sorted by last_message_at.
export const GET = inboxRoute('admin/inbox/conversations:list', async ({ req, auth, me }) => {
  const q = parseQuery(req, listQuery)
  if (!q.ok) return q.res
  const all = await queryConversations(auth.db, q.data, me)
  const { page, pageSize } = q.data
  return json({
    rows: all.slice((page - 1) * pageSize, page * pageSize).map((c) => ({ id: c.id, customerId: c.customer_id, channel: c.channel, status: c.status, assignedTo: c.assigned_to, tags: c.tags ?? [], unread: c.unread, lastMessageAt: c.last_message_at, lastInboundAt: c.last_inbound_at, thread: c.external_id ?? c.wa_phone })),
    total: all.length, page, pageSize,
  })
})
