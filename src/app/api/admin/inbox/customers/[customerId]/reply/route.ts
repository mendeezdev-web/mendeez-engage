import { getEnv } from '@/server/env'
import { json, parseJson } from '../../../../../_lib/http'
import { replyBody, sendReply } from '@/server/admin/inbox'
import { audit, inboxRoute, paramOf } from '../../../_lib'
import { idParam } from '../../../../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Reply to a customer on one channel (body.channel). Goes through the send queue and the send gate; nothing is sent from here.
export const POST = inboxRoute('admin/inbox/customers/[id]/reply', async (ctx) => {
  const id = paramOf(ctx, 'customerId', idParam)
  if (!id.ok) return id.res
  const body = await parseJson(ctx.req, replyBody)
  if (!body.ok) return body.res
  const res = await sendReply(getEnv(), ctx.auth.db, { customerId: id.value, channel: body.data.channel, userId: ctx.me, body: body.data })
  await audit(ctx.auth.db, ctx.auth.user, 'send', 'conversation', res.conversationId, { channel: res.channel, message_id: res.messageId, template: body.data.template?.id ?? null })
  return json(res, 202)
})
