// fetch stub for provider adapters: records calls and answers per host.
import { vi } from 'vitest'

export interface FakeCall { url: string; method: string; body: unknown }
export interface FakeProvider {
  calls: FakeCall[]
  /** Next responses (status, body) used before falling back to success. */
  failWith(status: number, body?: unknown, times?: number): void
  restore(): void
}

export function installFakeProviders(): FakeProvider {
  const calls: FakeCall[] = []
  const failures: Array<{ status: number; body: unknown }> = []
  let n = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
    const u = String(url)
    let body: unknown = init?.body
    try { body = init?.body ? JSON.parse(String(init.body)) : null } catch { /* not json */ }
    calls.push({ url: u, method: init?.method ?? 'GET', body })
    const f = failures.shift()
    if (f) return new Response(typeof f.body === 'string' ? f.body : JSON.stringify(f.body), { status: f.status })
    n++
    if (u.includes('graph.facebook.com')) return new Response(JSON.stringify({ messages: [{ id: `wamid.${n}` }] }), { status: 200 })
    if (u.includes('sms.test')) return new Response(JSON.stringify({ id: `sms-${n}` }), { status: 200 })
    if (u.includes('oms.test')) return new Response('{}', { status: 200 })
    return new Response(JSON.stringify({ id: `id-${n}` }), { status: 200 })
  }))
  return {
    calls,
    failWith(status, body = { error: 'down' }, times = 1) { for (let i = 0; i < times; i++) failures.push({ status, body }) },
    restore() { vi.unstubAllGlobals() },
  }
}
