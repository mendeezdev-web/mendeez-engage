// Identity resolution: match a person across sources by PHONE first (normalised +92 3xx xxxxxxx), then EMAIL,
// then SHOPIFY CUSTOMER ID. Anonymous website visitors are stitched to the profile once they are known.
import type { CustomerRow } from '../types'
import { DbError, one, type Db } from '../db/rest'
import { normalizeEmail, normalizePkPhone } from '../lib/phone'

export type MatchKey = 'phone' | 'email' | 'shopify_id' | 'gtech_id' | 'chatbot_id'

export interface IdentityInput {
  phone?: string | null
  email?: string | null
  shopifyId?: string | null
  gtechId?: string | null
  chatbotId?: string | null
  anonymousId?: string | null
  name?: string | null
  city?: string | null
  gender?: 'male' | 'female' | 'other' | null
  language?: 'English' | 'Urdu' | null
  birthday?: string | null
  custom?: Record<string, unknown>
  /** Where this identity came from (shopify, oms, gtech, tracking_script, csv_upload, chatbot, api). */
  source: string
}

export interface ResolveResult {
  customer: CustomerRow
  created: boolean
  matchedOn: MatchKey | null
  /** Number of earlier anonymous events attached to the profile. */
  stitchedEvents: number
  invalidPhone: boolean
}

interface Keys { phone: string | null; email: string | null; shopifyId: string | null; gtechId: string | null; chatbotId: string | null }

export function normalizeKeys(i: IdentityInput): Keys & { invalidPhone: boolean } {
  const phone = normalizePkPhone(i.phone)
  return {
    phone,
    email: normalizeEmail(i.email),
    shopifyId: i.shopifyId ? String(i.shopifyId) : null,
    gtechId: i.gtechId ? String(i.gtechId) : null,
    chatbotId: i.chatbotId ? String(i.chatbotId) : null,
    invalidPhone: !!i.phone && !phone,
  }
}

/**
 * Pure priority rule. `found` = the customer id each key resolved to (or null).
 * Priority: phone, then email, then Shopify id (then GTECH / chatbot ids as last resorts).
 * When different keys resolve to DIFFERENT customers the highest priority wins and the others are reported as
 * `conflicts` so a manual merge can be suggested (we never auto-merge two real profiles).
 */
export function pickMatch(found: Partial<Record<MatchKey, string | null>>): { customerId: string; matchedOn: MatchKey; conflicts: Array<{ key: MatchKey; customerId: string }> } | null {
  const order: MatchKey[] = ['phone', 'email', 'shopify_id', 'gtech_id', 'chatbot_id']
  let winner: { customerId: string; matchedOn: MatchKey } | null = null
  const conflicts: Array<{ key: MatchKey; customerId: string }> = []
  for (const k of order) {
    const id = found[k]
    if (!id) continue
    if (!winner) winner = { customerId: id, matchedOn: k }
    else if (id !== winner.customerId) conflicts.push({ key: k, customerId: id })
  }
  return winner ? { ...winner, conflicts } : null
}

async function loadActive(db: Db, id: string): Promise<CustomerRow | null> {
  let cur = await one<CustomerRow>(db, 'customers', { id })
  for (let hops = 0; cur && cur.merged_into && hops < 5; hops++) cur = await one<CustomerRow>(db, 'customers', { id: cur.merged_into })
  return cur
}

async function lookup(db: Db, type: MatchKey, value: string | null): Promise<string | null> {
  if (!value) return null
  const row = await one<{ customer_id: string }>(db, 'customer_identities', { type, value })
  return row?.customer_id ?? null
}

/**
 * `untrusted: true` is for callers that nobody has authenticated (the tracking script's identify call, public sign-up forms): the supplied
 * identifiers are claims, not facts. An untrusted call may MATCH an existing profile and may CREATE a new one, but it never changes an existing
 * profile: no new email / phone / ids are attached (that would redirect that customer's future mail to an attacker and poison matching),
 * no blank fields are filled and no merge suggestion is queued (anonymous browsing is still stitched).
 */
export async function resolveCustomer(db: Db, input: IdentityInput, opts: { create?: boolean; untrusted?: boolean } = {}): Promise<ResolveResult | null> {
  const create = opts.create ?? true
  const untrusted = opts.untrusted ?? false
  const k = normalizeKeys(input)

  const found: Partial<Record<MatchKey, string | null>> = {
    phone: await lookup(db, 'phone', k.phone),
    email: await lookup(db, 'email', k.email),
    shopify_id: await lookup(db, 'shopify_id', k.shopifyId),
    gtech_id: await lookup(db, 'gtech_id', k.gtechId),
    chatbot_id: await lookup(db, 'chatbot_id', k.chatbotId),
  }
  // resolve merged chains so that two keys pointing at a merged + surviving profile are not seen as a conflict
  for (const key of Object.keys(found) as MatchKey[]) {
    const id = found[key]
    if (id) found[key] = (await loadActive(db, id))?.id ?? null
  }
  const match = pickMatch(found)

  let customer: CustomerRow | null = null
  let created = false
  let matchedOn: MatchKey | null = null

  if (match) {
    customer = await loadActive(db, match.customerId)
    matchedOn = match.matchedOn
    if (!untrusted) for (const c of match.conflicts) await suggestMerge(db, match.customerId, c.customerId, c.key)
  } else if (create && (k.phone || k.email || k.shopifyId || k.gtechId || k.chatbotId || input.anonymousId)) {
    if (!k.phone && !k.email && !k.shopifyId && !k.gtechId && !k.chatbotId) return null // anonymous only: stays anonymous
    try {
      const rows = await db.insert<CustomerRow>('customers', {
        name: input.name ?? null, phone_e164: k.phone, email: k.email, shopify_customer_id: k.shopifyId, gtech_id: k.gtechId,
        city: input.city ?? null, gender: input.gender ?? null, language: input.language ?? 'English', birthday: input.birthday ?? null,
        custom: input.custom ?? {},
      })
      customer = rows[0] ?? null
      created = !!customer
    } catch (e) {
      // two webhooks raced to create the same customer: the unique index rejected ours, so re-resolve once
      if (e instanceof DbError && e.status === 409) return resolveCustomer(db, input, { create: false, untrusted })
      throw e
    }
  }
  if (!customer) return null

  if (untrusted && !created) {
    // claims never modify an existing profile. Anonymous browsing from this browser is still stitched (that is the point of identify);
    // the events are attributed, but nothing that decides WHERE we message the customer can change.
    const stitchedEvents = input.anonymousId ? Number(await db.rpc<number>('stitch_visitor', { p_anonymous: input.anonymousId, p_customer: customer.id })) || 0 : 0
    return { customer, created, matchedOn, stitchedEvents, invalidPhone: k.invalidPhone }
  }

  // attach any key we have not seen before (a customer can have several emails / phones over time)
  const known: Array<[MatchKey, string | null]> = [['phone', k.phone], ['email', k.email], ['shopify_id', k.shopifyId], ['gtech_id', k.gtechId], ['chatbot_id', k.chatbotId]]
  const patch: Record<string, unknown> = {}
  for (const [type, value] of known) {
    if (!value) continue
    const owner = found[type]
    if (!owner) {
      await db.insert('customer_identities', { customer_id: customer.id, type, value, source: input.source }, { onConflict: 'type,value', ignoreDuplicates: true })
      if (type === 'phone' && !customer.phone_e164) patch.phone_e164 = value
      if (type === 'email' && !customer.email) patch.email = value
      if (type === 'shopify_id' && !customer.shopify_customer_id) patch.shopify_customer_id = value
      if (type === 'gtech_id' && !customer.gtech_id) patch.gtech_id = value
    }
  }
  if (created) {
    // identity rows for the fields we just inserted
    for (const [type, value] of known) {
      if (value) await db.insert('customer_identities', { customer_id: customer.id, type, value, source: input.source }, { onConflict: 'type,value', ignoreDuplicates: true })
    }
  }
  // fill blanks only: a source never overwrites data another source already provided
  const fill = (col: keyof CustomerRow, v: unknown) => { if (v != null && v !== '' && (customer![col] == null || customer![col] === '')) patch[col as string] = v }
  if (!created) {
    fill('name', input.name); fill('city', input.city); fill('gender', input.gender); fill('birthday', input.birthday)
    if (input.language && !customer.language) patch.language = input.language
    if (input.custom && Object.keys(input.custom).length) patch.custom = { ...input.custom, ...customer.custom }
  }
  if (Object.keys(patch).length) {
    const rows = await db.update<CustomerRow>('customers', { id: customer.id }, patch)
    customer = rows[0] ?? { ...customer, ...patch }
  }

  let stitched = 0
  if (input.anonymousId) stitched = Number(await db.rpc<number>('stitch_visitor', { p_anonymous: input.anonymousId, p_customer: customer.id })) || 0

  return { customer, created, matchedOn, stitchedEvents: stitched, invalidPhone: k.invalidPhone }
}

async function suggestMerge(db: Db, a: string, b: string, matchedOn: MatchKey): Promise<void> {
  if (a === b) return
  const [x, y] = a < b ? [a, b] : [b, a]
  await db.insert('merge_suggestions', { customer_a: x, customer_b: y, matched_on: matchedOn }, { onConflict: 'customer_a,customer_b', ignoreDuplicates: true })
}

/** Manual merge (admin UI). Moves everything to `primary` and records the merge; see SQL merge_customers. */
export async function mergeCustomers(db: Db, primary: string, secondary: string, userId: string | null, reason?: string): Promise<void> {
  await db.rpc('merge_customers', { p_primary: primary, p_secondary: secondary, p_by: userId, p_reason: reason ?? null })
}
