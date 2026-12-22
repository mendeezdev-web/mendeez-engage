import { json } from '../../../../../_lib/http'
import { conversationsOfKey, handoverConversations, InboxError } from '@/server/admin/inbox'
import { audit, inboxRoute, paramOf, threadKey } from '../../../_lib'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// A person takes over from the chatbot (same transition as POST /api/v1/conversations/[id]/handover).
export const POST = inboxRoute('admin/inbox/customers/[id]/handover', async (ctx) => {
  const key = paramOf(ctx, 'customerId', threadKey)
  if (!key.ok) return key.res
  const convs = await conversationsOfKey(ctx.auth.db, key.value)
  if (!convs.length) throw new InboxError(404, 'conversation not found', 'not_found')
  const done = await handoverConversations(ctx.auth.db, convs, ctx.me)
  await audit(ctx.auth.db, ctx.auth.user, 'update', 'conversation', key.value, { handover: true, conversations: done.length })
  return json({ ok: true, updated: done })
})
