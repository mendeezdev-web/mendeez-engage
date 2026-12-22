import 'server-only'
import { fail } from '../../_lib/http'
import { AudienceError } from '@/server/admin/audience'
import { RuleError } from '@/server/admin/audience-rules'

/** Turns the audience module's expected failures into JSON errors; anything else reaches safe() and becomes a 500. */
export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof AudienceError) return fail(e.status, e.message, e.extra ? { details: e.extra } : {})
    if (e instanceof RuleError) return fail(422, e.message, { code: 'unprocessable' })
    throw e
  }
}
