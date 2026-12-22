import { idParam, json } from '../../../../../_lib/http'
import { InboxError, handoverConversations } from '@/server/admin/inbox'
import { one } from '@/server/db/rest'
import type { ConversationRow } from '@/server/admin/inbox-inbound'
import { audit, inboxRoute, paramOf } from '../../../_lib'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// A person takes over from the chatbot (same transition as POST /api/v1/conversations/[id]/handover).
export const POST = inboxRoute('admin/inbox/conversations/[id]/handover', async (ctx) => {
  const id = paramOf(ctx, 'id', idParam)
  if (!id.ok) return id.res
  const conv = await one<ConversationRow>(ctx.auth.db, 'conversations', { id: id.value })
  if (!conv) throw new InboxError(404, 'conversation not found', 'not_found')
  const done = await handoverConversations(ctx.auth.db, [conv], ctx.me)
  await audit(ctx.auth.db, ctx.auth.user, 'update', 'conversation', id.value, { handover: true })
  return json({ ok: true, updated: done })
})
