import { z } from 'zod'
import { json, parseJson, idParam } from '../../../../../_lib/http'
import { linkThreadToCustomer } from '@/server/admin/inbox-link'
import { audit, inboxRoute, paramOf, threadKey } from '../../../_lib'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const body = z.object({ targetCustomerId: idParam, confirm: z.boolean().optional() })

// "Link to existing customer": merges an Instagram / Messenger / live-chat thread into a customer we already know (their phone / email profile,
// orders and other conversations become one thread). A source profile with its own phone, email or orders is refused (409) unless confirm is true.
export const POST = inboxRoute('admin/inbox/customers/[id]/link', async (ctx) => {
  const key = paramOf(ctx, 'customerId', threadKey)
  if (!key.ok) return key.res
  const b = await parseJson(ctx.req, body)
  if (!b.ok) return b.res
  const res = await linkThreadToCustomer(ctx.auth.db, { key: key.value, targetCustomerId: b.data.targetCustomerId, userId: ctx.me, confirm: b.data.confirm })
  await audit(ctx.auth.db, ctx.auth.user, 'link', 'customer', res.customerId, { thread: key.value, source_customer_id: res.sourceCustomerId, merged: res.merged, conversations: res.conversations.length, confirmed: b.data.confirm ?? false })
  return json(res)
})
