import { z } from 'zod'
import { PERMISSIONS, audit, userUuid } from '../../../_lib/auth'
import { fail, json, parseJson } from '../../../_lib/http'
import { getGroup, getWarmup, getWebsiteMeta, isGroup, putGroup, validateGroup } from '@/server/admin/settings'
import { adminRoute } from '../_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Settings groups stored in the key/value table: brand, brand-guide, consent, sending-rules, tracking-links, vouchers, website.
type P = { group: string }

export const GET = adminRoute<P>('admin/settings:get', PERMISSIONS.view, async ({ auth, params }) => {
  if (!isGroup(params.group)) return fail(404, 'unknown settings group')
  const g = await getGroup(auth.db, params.group)
  if (params.group === 'sending-rules') return json({ ...g, warmup: await getWarmup(auth.db) })
  if (params.group === 'website') return json({ ...g, tracking: await getWebsiteMeta(auth.db) })
  return json(g)
})

export const PUT = adminRoute<P>('admin/settings:put', PERMISSIONS.settings, async ({ req, auth, params }) => {
  if (!isGroup(params.group)) return fail(404, 'unknown settings group')
  const body = await parseJson(req, z.record(z.string(), z.unknown()))
  if (!body.ok) return body.res
  const data = validateGroup(params.group, body.data)
  const g = await putGroup(auth.db, params.group, data, userUuid(auth.user))
  await audit(auth.db, auth.user, 'update', 'settings', params.group)
  return json(g)
})
