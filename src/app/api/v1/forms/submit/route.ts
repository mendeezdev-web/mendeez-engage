import { getEnv } from '@/server/env'
import { checkSiteKey, corsRoute, optionsRoute } from '../../../_lib/cors'
import { formSchema, submitForm } from '../../../_lib/handlers/public'
import { fail, json, parseJson } from '../../../_lib/http'
import { rateLimitIp, rateLimitKey } from '../../../_lib/ratelimit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const OPTIONS = optionsRoute()

// Pop-up / form sign-up: profile + per-channel opt-in with its source + discount code. Public: site key + 30 submissions / IP / minute.
export const POST = corsRoute('v1/forms/submit', async (req, db, headers) => {
  if (!(await rateLimitIp(req, 'forms', 30))) return fail(429, 'rate limited', { headers })
  const parsed = await parseJson(req, formSchema, { headers })
  if (!parsed.ok) return parsed.res
  if (!(await checkSiteKey(db, parsed.data.key))) return fail(401, 'invalid request', { headers })
  // per-identifier limits (an attacker rotating IPs must not be able to bomb one phone / email with confirmations): 3 an hour each
  const { phone, email } = parsed.data.fields
  if (phone && !(await rateLimitKey('forms:phone', phone.replace(/\D/g, ''), 3))) return fail(429, 'rate limited', { headers })
  if (email && !(await rateLimitKey('forms:email', email, 3))) return fail(429, 'rate limited', { headers })
  const r = await submitForm(getEnv(), db, parsed.data)
  if (!r.ok) return fail(422, r.error, { headers })
  return json({ ok: true, discount_code: r.discount_code, pending_confirmation: r.pending_confirmation }, 200, headers) // no `created`: do not reveal whether a phone / email is already a customer
})
