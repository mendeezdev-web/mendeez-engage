// Customers known only by a platform id (Instagram-scoped id, Messenger page-scoped id, live-chat visitor id).
//
// customer_identities (type, value) is unique, so one id is one customer. A sender nobody knows gets a minimal profile: no phone, no email, no
// consent rows (consent unknown = no marketing, and these channels are reply-only anyway) and an activity_log entry, exactly like a first
// inbound SMS / email. When the person later gives a phone or email (live-chat form, an agent's "Link to existing customer"), the thread is
// merged into that customer's profile with the manual-merge helper, so the inbox shows ONE customer.
import type { Db } from '../db/rest'
import { isUniqueViolation, one } from '../db/rest'
import type { CustomerRow } from '../types'
import { CHANNELS, type ReplyOnlyChannel } from './inbox-channels'

export type SocialIdentityType = NonNullable<(typeof CHANNELS)[ReplyOnlyChannel]['identityType']>

/** Follow merged_into chains to the surviving profile. */
export async function loadActiveCustomer(db: Db, id: string): Promise<CustomerRow | null> {
  let cur = await one<CustomerRow>(db, 'customers', { id })
  for (let hops = 0; cur && cur.merged_into && hops < 5; hops++) cur = await one<CustomerRow>(db, 'customers', { id: cur.merged_into })
  return cur && !cur.merged_into ? cur : null
}

export async function findIdentityCustomer(db: Db, type: SocialIdentityType, value: string): Promise<CustomerRow | null> {
  const row = await one<{ customer_id: string }>(db, 'customer_identities', { type, value })
  return row ? loadActiveCustomer(db, row.customer_id) : null
}

/**
 * An automatically created profile that nobody has enriched yet: no phone, no email, no store ids, no orders.
 * Only such a profile may be merged into another one without a second confirmation.
 */
export const isStubCustomer = (c: Pick<CustomerRow, 'phone_e164' | 'email' | 'shopify_customer_id' | 'gtech_id' | 'total_orders'>): boolean =>
  !c.phone_e164 && !c.email && !c.shopify_customer_id && !c.gtech_id && !(Number(c.total_orders) > 0)

export interface ResolvedIdentity { customer: CustomerRow; created: boolean }

export async function resolveIdentityCustomer(
  db: Db, type: SocialIdentityType, value: string, o: { name?: string | null; source: string; channelLabel: string; create?: boolean; /** Called once, for a brand-new profile only (one cheap Graph call). Errors are ignored. */ lookupName?: () => Promise<string | null> },
): Promise<ResolvedIdentity | null> {
  const known = await findIdentityCustomer(db, type, value)
  if (known) return { customer: known, created: false }
  if (o.create === false) return null
  const name = o.name?.trim() || (await o.lookupName?.().catch(() => null))?.trim() || null
  const customer = (await db.insert<CustomerRow>('customers', { name, language: 'English', custom: {} }))[0]!
  try {
    await db.insert('customer_identities', { customer_id: customer.id, type, value, source: o.source })
  } catch (e) {
    // two webhooks raced to create the same sender: the unique (type, value) kept the first; drop our empty profile and use theirs
    if (!isUniqueViolation(e)) throw e
    await db.delete('customers', { id: customer.id }).catch(() => undefined)
    const winner = await findIdentityCustomer(db, type, value)
    if (winner) return { customer: winner, created: false }
    throw e
  }
  await db.insert('activity_log', { user_id: null, action: 'create', entity_type: 'customer', entity_id: customer.id, detail: { source: o.source, reason: `first inbound ${o.channelLabel} message`, actor: 'system' }, ai_generated: false, ai_prompt: null })
  return { customer, created: true }
}
