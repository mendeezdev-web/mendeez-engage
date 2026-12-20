// SSRF-safe outbound POST for customer/admin-configured URLs (outgoing webhooks): https only, public addresses only, no redirects.
//  * the hostname is resolved HERE, every resolved address must be public (private, loopback, link-local, CGNAT, multicast, metadata ranges are refused),
//  * the connection is made to that checked address (pinned `lookup`), so DNS rebinding between check and connect is not possible,
//  * 3xx answers are returned as-is (never followed): a public URL cannot bounce the server to an internal host.
import { lookup as dnsLookup } from 'node:dns/promises'
import { request } from 'node:https'
import { isIP } from 'node:net'

/** Literal-host check only (no DNS): used when a webhook is saved. */
export function isPublicHttpsUrl(raw: string): boolean {
  let u: URL
  try { u = new URL(raw) } catch { return false }
  if (u.protocol !== 'https:' || u.username || u.password) return false
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || (!h.includes('.') && !h.includes(':'))) return false
  if (h.includes(':') || isIP(h)) return isPublicIp(h)
  return true
}

/** true when the (literal) IP address is routable on the public internet. */
export function isPublicIp(ip: string): boolean {
  const h = ip.toLowerCase().replace(/^\[|\]$/g, '')
  if (h.includes(':')) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h) // IPv4-mapped IPv6
    if (mapped) return isPublicIp(mapped[1]!)
    return !(h === '::1' || h === '::' || h.startsWith('fc') || h.startsWith('fd') || /^fe[89ab]/.test(h) || h.startsWith('ff') || h.startsWith('::ffff:') || h.startsWith('64:ff9b:') || h.startsWith('2001:db8') || h.startsWith('100::'))
  }
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h)
  if (!m) return false
  const [a, b] = [Number(m[1]), Number(m[2])]
  return !(a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || (a === 100 && b >= 64 && b <= 127) || a >= 224)
}

export interface SafePostResult { status: number }
export interface SafePostOptions { headers: Record<string, string>; body: string; timeoutMs: number; /** tests */ resolve?: (host: string) => Promise<string[]> }

/** POSTs `body` to a public https URL. Throws when the URL or any address it resolves to is not public. Resolves with the status (redirects are NOT followed). */
export async function safePost(rawUrl: string, o: SafePostOptions): Promise<SafePostResult> {
  if (!isPublicHttpsUrl(rawUrl)) throw new Error('URL is not a public https endpoint')
  const u = new URL(rawUrl)
  const host = u.hostname.replace(/^\[|\]$/g, '')
  const addrs = isIP(host) ? [host] : await (o.resolve ?? (async (h: string) => (await dnsLookup(h, { all: true })).map((a) => a.address)))(host)
  if (!addrs.length || !addrs.every(isPublicIp)) throw new Error('URL resolves to a non-public address')
  const pinned = addrs[0]!
  return new Promise<SafePostResult>((resolve, reject) => {
    const req = request({
      protocol: 'https:', hostname: host, port: u.port || 443, path: `${u.pathname}${u.search}`, method: 'POST', servername: isIP(host) ? undefined : host,
      headers: { ...o.headers, 'Content-Length': String(Buffer.byteLength(o.body)) }, timeout: o.timeoutMs,
      lookup: (_h, _opts, cb) => { (cb as (e: null, addr: string, family: number) => void)(null, pinned, isIP(pinned)) }, // connect to the checked address only
    }, (res) => { res.resume(); resolve({ status: res.statusCode ?? 0 }) })
    req.on('timeout', () => req.destroy(Object.assign(new Error('timed out'), { name: 'TimeoutError' })))
    req.on('error', reject)
    req.end(o.body)
  })
}
