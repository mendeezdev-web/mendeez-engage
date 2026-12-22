import { idParam, json, parseJson } from '../../../../_lib/http'
import { getConversation, patchBody, patchConversations } from '@/server/admin/inbox'
import { audit, inboxRoute, paramOf } from '../../_lib'
import { one } from '@/server/db/rest'
import type { ConversationRow } from '@/server/admin/inbox-inbound'
import { InboxError } from '@/server/admin/inbox'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = inboxRoute('admin/inbox/conversations/[id]:get', async (ctx) => {
  const id = paramOf(ctx, 'id', idParam)
  if (!id.ok) return id.res
  return json(await getConversation(ctx.auth.db, id.value))
})

// Assign, close / re-open, tags.
export const PATCH = inboxRoute('admin/inbox/conversations/[id]:patch', async (ctx) => {
  const id = paramOf(ctx, 'id', idParam)
  if (!id.ok) return id.res
  const body = await parseJson(ctx.req, patchBody)
  if (!body.ok) return body.res
  const conv = await one<ConversationRow>(ctx.auth.db, 'conversations', { id: id.value })
  if (!conv) throw new InboxError(404, 'conversation not found', 'not_found')
  // a single conversation: act on it alone (re-opening is allowed when no other conversation of that channel is open)
  const res = await patchConversations(ctx.auth.db, [conv], body.data)
  await audit(ctx.auth.db, ctx.auth.user, 'update', 'conversation', id.value, { ...body.data })
  return json(res)
})
