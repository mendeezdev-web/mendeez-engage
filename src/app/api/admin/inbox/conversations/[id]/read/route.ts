import { idParam, json } from '../../../../../_lib/http'
import { InboxError, markRead } from '@/server/admin/inbox'
import { one } from '@/server/db/rest'
import type { ConversationRow } from '@/server/admin/inbox-inbound'
import { inboxRoute, paramOf } from '../../../_lib'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = inboxRoute('admin/inbox/conversations/[id]/read', async (ctx) => {
  const id = paramOf(ctx, 'id', idParam)
  if (!id.ok) return id.res
  const conv = await one<ConversationRow>(ctx.auth.db, 'conversations', { id: id.value })
  if (!conv) throw new InboxError(404, 'conversation not found', 'not_found')
  await markRead(ctx.auth.db, [conv])
  return json({ ok: true })
})
