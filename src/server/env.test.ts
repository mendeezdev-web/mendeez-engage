import { describe, expect, it } from 'vitest'
import { parseEnv } from './env'

describe('parseEnv', () => {
  it('only SUPABASE_URL is mandatory; the rest default (a missing provider secret must not crash the app)', () => {
    const e = parseEnv({ SUPABASE_URL: 'https://x.supabase.co' })
    expect(e.SUPABASE_URL).toBe('https://x.supabase.co')
    expect(e.EMAIL_PROVIDER).toBe('resend')
    expect(e.WA_GRAPH_VERSION).toBe('v21.0')
    expect(e.CRON_SECRET).toBe('')
    expect(e.CHATBOT_FORWARD_URL).toBeUndefined()
  })
  it('fails with a readable message when SUPABASE_URL is missing; empty strings count as unset', () => {
    expect(() => parseEnv({})).toThrow(/SUPABASE_URL/)
    expect(() => parseEnv({ SUPABASE_URL: '' })).toThrow(/SUPABASE_URL/)
  })
  it('rejects an unknown EMAIL_PROVIDER and never reads the service-role key', () => {
    expect(() => parseEnv({ SUPABASE_URL: 'u', EMAIL_PROVIDER: 'mailgun' })).toThrow(/EMAIL_PROVIDER/)
    const e = parseEnv({ SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 'secret' }) as unknown as Record<string, unknown>
    expect(JSON.stringify(e)).not.toContain('secret')
  })
  it('falls back to NEXT_PUBLIC_SUPABASE_URL', () => {
    expect(parseEnv({ NEXT_PUBLIC_SUPABASE_URL: 'https://y.supabase.co' }).SUPABASE_URL).toBe('https://y.supabase.co')
  })
})
