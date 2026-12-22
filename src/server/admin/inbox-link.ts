// "Link to existing customer": attach a thread known only by a platform id (Instagram, Messenger, live chat) to a customer we already have,
// so the customer's phone / email profile, orders and every other conversation show as ONE thread.
//
// Mechanics: the manual merge (merge_customers, src/server/core/identity.ts) moves identities, conversations, messages, events and orders of the
// source profile to the target and records the merge. A profile that was created automatically from the first message (no phone, no email, no
// store ids, no orders = a "stub") merges without a second question. A source profile that already has real data is refused (409) unless the
// agent confirms, so one click can never fold two real people together.
import { one, type Db } from '../db/rest'
import { mergeCustomers } from '../core/identity'
import { normalizePkPhone } from '../lib/phone'
import type { CustomerRow } from '../types'
import { InboxError, channelDef, isReplyOnlyChannel, type InboxChannel } from './inbox-channels'
import { findIdentityCustomer, isStubCustomer, loadActiveCustomer } from './inbox-identity'
import type { ConversationRow } from './inbox-inbound'
import { conversationsOfKey } from './inbox'

export interface CustomerHit { id: string; name: string | null; phone: string | null; email: string | null }

/** Search customers by name, phone or email (the same three columns as the inbox search box). At least 2 characters. */
export async function searchCustomers(db: Db, raw: string, limit = 10): Promise<CustomerHit[]> {
  const term = raw.replace(/[%*_,()]/g, ' ').trim()
  if (term.length < 2) return []
  const phone = normalizePkPhone(term)
  const likes = [`%${term}%`, ...(phone && phone !== term ? [`%${phone}%`] : [])]
  const found = new Map<string, CustomerHit>()
  const cols = 'id,name,phone_e164,email'
  const batches = await Promise.all(['name', 'phone_e164', 'email'].flatMap((col) => likes.map((like) => db.select<Pick<CustomerRow, 'id' | 'name' | 'phone_e164' | 'email'>>('customers', { where: { [col]: { like }, merged_into: null }, columns: cols, limit }))))
  for (const r of batches.flat()) if (!found.has(r.id)) found.set(r.id, { id: r.id, name: r.name, phone: r.phone_e164, email: r.email })
  return [...found.values()].slice(0, limit)
}

export interface LinkResult { customerId: string; merged: boolean; sourceCustomerId: string | null; conversations: string[] }

export async function linkThreadToCustomer(db: Db, a: { key: string; targetCustomerId: string; userId: string | null; confirm?: boolean }): Promise<LinkResult> {
  const target = await loadActiveCustomer(db, a.targetCustomerId)
  if (!target) throw new InboxError(404, 'customer not found', 'not_found')
  const convs: ConversationRow[] = await conversationsOfKey(db, a.key)
  if (!convs.length) throw new InboxError(404, 'conversation not found', 'not_found')
  const social = convs.filter((c) => isReplyOnlyChannel(c.channel))
  if (!social.length) throw new InboxError(422, 'only Instagram, Messenger and live chat threads can be linked to another customer', 'validation_failed')

  // the profile that currently owns this thread: the thread key's customer, or (orphan conversation) whoever owns the platform id
  let source: CustomerRow | null = a.key.startsWith('conversation:') ? null : await loadActiveCustomer(db, a.key)
  if (!source) {
    for (const c of social) {
      const type = channelDef(c.channel as InboxChannel).identityType
      const owner = type && c.external_id ? await findIdentityCustomer(db, type, c.external_id) : null
      if (owner) { source = owner; break }
    }
  }

  if (source && source.id === target.id) throw new InboxError(422, 'this thread already belongs to that customer', 'validation_failed')
  if (source) {
    if (!isStubCustomer(source) && !a.confirm) {
      throw new InboxError(409, 'This contact already has its own profile (phone, email or orders). Confirm to merge it into the selected customer.', 'identity_owned', { sourceCustomerId: source.id, sourceName: source.name })
    }
    await mergeCustomers(db, target.id, source.id, a.userId, `inbox: ${social.map((c) => c.channel).join(', ')} thread linked to an existing customer`)
  } else {
    // nobody owns the platform id yet (orphan thread): attach it to the target
    for (const c of social) {
      const type = channelDef(c.channel as InboxChannel).identityType
      if (type && c.external_id) await db.insert('customer_identities', { customer_id: target.id, type, value: c.external_id, source: 'inbox_link' }, { onConflict: 'type,value', ignoreDuplicates: true })
    }
  }
  const moved: string[] = []
  for (const c of convs) {
    const row = await one<ConversationRow>(db, 'conversations', { id: c.id })
    if (row && row.customer_id !== target.id) { await db.update('conversations', { id: c.id }, { customer_id: target.id }); moved.push(c.id) } else if (row) moved.push(c.id)
  }
  return { customerId: target.id, merged: !!source, sourceCustomerId: source?.id ?? null, conversations: moved }
}
