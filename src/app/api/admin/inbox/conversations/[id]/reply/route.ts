import { getEnv } from '@/server/env'
import { idParam, json, parseJson } from '../../../../../_lib/http'
import { InboxError, replyBody, sendReply } from '@/server/admin/inbox'
import { one } from '@/server/db/rest'
import type { ConversationRow } from '@/server/admin/inbox-inbound'
import { audit, inboxRoute, paramOf } from '../../../_lib'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Reply in this conversation (its channel). WhatsApp: free text only inside 24 h of the customer's last message, else body.template.
export const POST = inboxRoute('admin/inbox/conversations/[id]/reply', async (ctx) => {
  const id = paramOf(ctx, 'id', idParam)
  if (!id.ok) return id.res
  const body = await parseJson(ctx.req, replyBody)
  if (!body.ok) return body.res
  const conv = await one<ConversationRow>(ctx.auth.db, 'conversations', { id: id.value })
  if (!conv?.customer_id) throw new InboxError(404, conv ? 'this conversation has no customer profile to reply to' : 'conversation not found', 'not_found')
  const res = await sendReply(getEnv(), ctx.auth.db, { customerId: conv.customer_id, conversationId: conv.id, userId: ctx.me, body: body.data })
  await audit(ctx.auth.db, ctx.auth.user, 'send', 'conversation', res.conversationId, { channel: res.channel, message_id: res.messageId, template: body.data.template?.id ?? null })
  return json(res, 202)
})
