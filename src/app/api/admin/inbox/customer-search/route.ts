import { z } from 'zod'
import { json, parseQuery } from '../../../_lib/http'
import { searchCustomers } from '@/server/admin/inbox-link'
import { inboxRoute } from '../_lib'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const query = z.object({ q: z.string().trim().min(2).max(100) })

// Find a customer by name, phone or email (the "Link to existing customer" picker). Max 10 hits; admin, manager and support only.
export const GET = inboxRoute('admin/inbox/customer-search', async ({ req, auth }) => {
  const q = parseQuery(req, query)
  if (!q.ok) return q.res
  return json({ customers: await searchCustomers(auth.db, q.data.q) })
})
