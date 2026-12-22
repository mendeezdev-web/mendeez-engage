import { json } from '../../../../../_lib/http'
import { conversationsOfKey, markRead } from '@/server/admin/inbox'
import { inboxRoute, paramOf, threadKey } from '../../../_lib'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = inboxRoute('admin/inbox/customers/[id]/read', async (ctx) => {
  const key = paramOf(ctx, 'customerId', threadKey)
  if (!key.ok) return key.res
  await markRead(ctx.auth.db, await conversationsOfKey(ctx.auth.db, key.value))
  return json({ ok: true })
})
