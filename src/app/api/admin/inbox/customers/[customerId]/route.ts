import { json, parseJson } from '../../../../_lib/http'
import { conversationsOfKey, getCustomerThread, patchBody, patchConversations } from '@/server/admin/inbox'
import { audit, inboxRoute, paramOf, threadKey } from '../../_lib'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// One customer: profile, per-channel state (can we reply, 24-hour window, consent) and ONE merged timeline across every channel,
// including the campaign / journey / COD / automated messages we sent.
export const GET = inboxRoute('admin/inbox/customers/[id]:get', async (ctx) => {
  const key = paramOf(ctx, 'customerId', threadKey)
  if (!key.ok) return key.res
  return json(await getCustomerThread(ctx.auth.db, key.value, ctx.me))
})

// Assign / close / re-open / tags for all the customer's conversations.
export const PATCH = inboxRoute('admin/inbox/customers/[id]:patch', async (ctx) => {
  const key = paramOf(ctx, 'customerId', threadKey)
  if (!key.ok) return key.res
  const body = await parseJson(ctx.req, patchBody)
  if (!body.ok) return body.res
  const res = await patchConversations(ctx.auth.db, await conversationsOfKey(ctx.auth.db, key.value), body.data)
  await audit(ctx.auth.db, ctx.auth.user, 'update', 'conversation', key.value, { ...body.data, conversations: res.updated.length })
  return json(res)
})
