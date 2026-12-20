// Short links with click tracking, automatic UTM tags, and signed unsubscribe links.
import type { Env } from '../types'
import type { Db } from '../db/rest'
import { randomCode, signToken } from '../lib/crypto'
import { getSetting } from '../lib/settings'

export interface UtmSettings { source: string; medium: string; campaign: string; shortener_domain: string }
export const DEFAULT_UTM: UtmSettings = { source: 'mendeez_engage', medium: '{{channel}}', campaign: '{{campaign_slug}}', shortener_domain: '' }

export function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
}

/** Adds utm_source / utm_medium / utm_campaign unless the URL already carries them. */
export function addUtm(url: string, utm: UtmSettings, ctx: { channel: string; campaignName?: string | null }): string {
  let u: URL
  try { u = new URL(url) } catch { return url }
  const fill = (t: string) => t.replace('{{channel}}', ctx.channel).replace('{{campaign_slug}}', slugify(ctx.campaignName ?? 'direct'))
  if (!u.searchParams.has('utm_source')) u.searchParams.set('utm_source', fill(utm.source))
  if (!u.searchParams.has('utm_medium')) u.searchParams.set('utm_medium', fill(utm.medium))
  if (!u.searchParams.has('utm_campaign')) u.searchParams.set('utm_campaign', fill(utm.campaign))
  return u.toString()
}

export interface LinkContext { messageId: string; customerId?: string | null; campaignId?: string | null; journeyId?: string | null; channel: string; campaignName?: string | null }

/** Creates a tracked short link: https://<domain>/api/s/<code>. The redirect route records the click. */
export async function createShortLink(env: Env, db: Db, url: string, ctx: LinkContext): Promise<string> {
  if (!hostAllowed(url, await linkHosts(env, db))) return url // not a link we vouch for: sent as-is, never behind our domain
  const utm = await getSetting(db, 'utm', DEFAULT_UTM)
  const target = addUtm(url, utm, ctx)
  const code = randomCode(7)
  await db.insert('short_links', { code, url: target, message_id: ctx.messageId, customer_id: ctx.customerId ?? null, campaign_id: ctx.campaignId ?? null, journey_id: ctx.journeyId ?? null })
  const base = utm.shortener_domain ? `https://${utm.shortener_domain}` : env.PUBLIC_BASE_URL.replace(/\/$/, '')
  return `${base}/api/s/${code}`
}

const URL_RE = /https?:\/\/[^\s<>"')]+/g

/**
 * Hosts a tracked short link may point to: our own domain, the shop, and anything the team lists in settings.links.allowed_hosts.
 * Customer-controlled text can contain URLs; shortening those would put them behind OUR domain (open redirect / phishing).
 */
export function allowedHosts(env: Env, extra: string[] = []): string[] {
  const own = (u: string) => { try { return new URL(u).hostname.toLowerCase() } catch { return '' } }
  return [own(env.PUBLIC_BASE_URL), env.SHOPIFY_SHOP_DOMAIN.toLowerCase(), ...extra.map((h) => h.toLowerCase())].filter(Boolean)
}
export function hostAllowed(url: string, hosts: string[]): boolean {
  let h: string
  try { const u = new URL(url); if (u.protocol !== 'https:' && u.protocol !== 'http:') return false; h = u.hostname.toLowerCase() } catch { return false }
  return hosts.some((a) => h === a || h.endsWith(`.${a}`))
}
async function linkHosts(env: Env, db: Db): Promise<string[]> {
  const cfg = await getSetting<{ allowed_hosts: string[] }>(db, 'links', { allowed_hosts: [] })
  return allowedHosts(env, cfg.allowed_hosts ?? [])
}

/** Shortens every http(s) link in plain text (SMS / WhatsApp text / push). Skips our own links. */
export async function shortenLinksInText(env: Env, db: Db, text: string, ctx: LinkContext): Promise<string> {
  const urls = [...new Set(text.match(URL_RE) ?? [])].filter((u) => !u.startsWith(env.PUBLIC_BASE_URL))
  let out = text
  for (const u of urls) out = out.split(u).join(await createShortLink(env, db, u, ctx))
  return out
}

/** Rewrites every <a href> in email HTML to a tracked link (unsubscribe and mailto/tel links are left alone). */
export async function trackLinksInHtml(env: Env, db: Db, html: string, ctx: LinkContext): Promise<string> {
  const hrefs = [...new Set([...html.matchAll(/href="(https?:\/\/[^"]+)"/g)].map((m) => m[1]!))].filter((u) => !u.startsWith(env.PUBLIC_BASE_URL) && !/unsubscribe/i.test(u))
  let out = html
  for (const h of hrefs) out = out.split(`href="${h}"`).join(`href="${await createShortLink(env, db, h.replace(/&amp;/g, '&'), ctx)}"`)
  return out
}

/** Unsubscribe links live as long as the mail does, but not forever (2 years). Purpose claim `typ: 'unsub'` keeps them from working as COD links. */
export const UNSUB_TTL_SECONDS = 730 * 86_400

export async function unsubscribeUrl(env: Env, customerId: string, channel: string): Promise<string> {
  const t = await signToken(env.LINK_SIGNING_SECRET, { typ: 'unsub', c: customerId, ch: channel }, UNSUB_TTL_SECONDS)
  return `${env.PUBLIC_BASE_URL.replace(/\/$/, '')}/api/u/${t}`
}
