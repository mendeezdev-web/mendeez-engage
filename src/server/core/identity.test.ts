import { describe, expect, it } from 'vitest'
import { pickMatch, resolveCustomer } from './identity'
import type { CustomerRow } from '../types'
import { MemoryDb } from '../testing/memdb'

describe('pickMatch (priority: phone > email > shopify id)', () => {
  it('prefers phone over email over shopify id', () => {
    expect(pickMatch({ phone: 'A', email: 'B', shopify_id: 'C' })).toMatchObject({ customerId: 'A', matchedOn: 'phone' })
    expect(pickMatch({ email: 'B', shopify_id: 'C' })).toMatchObject({ customerId: 'B', matchedOn: 'email' })
    expect(pickMatch({ shopify_id: 'C' })).toMatchObject({ customerId: 'C', matchedOn: 'shopify_id' })
  })
  it('reports conflicts when keys point at different customers', () => {
    const m = pickMatch({ phone: 'A', email: 'B', shopify_id: 'A' })!
    expect(m.customerId).toBe('A')
    expect(m.conflicts).toEqual([{ key: 'email', customerId: 'B' }])
  })
  it('returns null when nothing matches', () => expect(pickMatch({ phone: null, email: undefined })).toBeNull())
})

describe('resolveCustomer', () => {
  it('creates a customer with normalised keys, then matches by phone across sources', async () => {
    const db = new MemoryDb()
    const a = await resolveCustomer(db, { phone: '0300 1234567', email: 'Ayesha@Example.com', name: 'Ayesha Khan', source: 'shopify' })
    expect(a?.created).toBe(true)
    expect(a?.customer.phone_e164).toBe('+923001234567')
    expect(a?.customer.email).toBe('ayesha@example.com')

    // same phone, written differently, different source, no email -> same profile
    const b = await resolveCustomer(db, { phone: '+92 300 1234567', source: 'gtech', gtechId: 'G-1' })
    expect(b?.created).toBe(false)
    expect(b?.matchedOn).toBe('phone')
    expect(b?.customer.id).toBe(a?.customer.id)
    expect(db.rows('customers')).toHaveLength(1)
    // the new GTECH key is attached to the same profile
    expect(db.rows('customer_identities').some((i) => i.type === 'gtech_id' && i.customer_id === a?.customer.id)).toBe(true)
  })

  it('falls back to email, then shopify id', async () => {
    const db = new MemoryDb()
    const a = await resolveCustomer(db, { email: 'bilal@example.com', shopifyId: '555', source: 'shopify' })
    const byEmail = await resolveCustomer(db, { email: 'BILAL@example.com', source: 'api' })
    expect(byEmail?.matchedOn).toBe('email')
    expect(byEmail?.customer.id).toBe(a?.customer.id)
    const byShopify = await resolveCustomer(db, { shopifyId: '555', source: 'shopify' })
    expect(byShopify?.matchedOn).toBe('shopify_id')
    expect(byShopify?.customer.id).toBe(a?.customer.id)
  })

  it('learns a new phone on a known email without overwriting existing data', async () => {
    const db = new MemoryDb()
    const a = await resolveCustomer(db, { email: 'sana@example.com', name: 'Sana Malik', city: 'Lahore', source: 'shopify' })
    const b = await resolveCustomer(db, { email: 'sana@example.com', phone: '0302 4445566', name: 'S. M.', city: 'Karachi', source: 'csv_upload' })
    expect(b?.customer.id).toBe(a?.customer.id)
    expect(b?.customer.phone_e164).toBe('+923024445566')
    expect(b?.customer.name).toBe('Sana Malik') // fill blanks only
    expect(b?.customer.city).toBe('Lahore')
  })

  it('suggests a manual merge instead of auto-merging when phone and email belong to different profiles', async () => {
    const db = new MemoryDb()
    const a = await resolveCustomer(db, { phone: '0300 1111111', source: 'gtech' })
    const b = await resolveCustomer(db, { email: 'both@example.com', source: 'shopify' })
    const c = await resolveCustomer(db, { phone: '0300 1111111', email: 'both@example.com', source: 'checkout' })
    expect(c?.customer.id).toBe(a?.customer.id) // phone wins
    expect(db.rows('customers')).toHaveLength(2) // nothing was merged automatically
    expect(db.rows('merge_suggestions')).toHaveLength(1)
    expect(b?.customer.id).not.toBe(a?.customer.id)
  })

  it('does not create a profile for an invalid phone and no other key', async () => {
    const db = new MemoryDb()
    expect(await resolveCustomer(db, { phone: '12345', source: 'api' })).toBeNull()
    expect(db.rows('customers')).toHaveLength(0)
  })

  it('follows merged profiles to the surviving one', async () => {
    const db = new MemoryDb()
    const a = await resolveCustomer(db, { phone: '0300 2222222', source: 'shopify' })
    const b = await resolveCustomer(db, { phone: '0300 3333333', source: 'shopify' })
    // manual merge b -> a: identities move, b is marked merged
    for (const i of db.rows('customer_identities')) if (i.customer_id === b?.customer.id) i.customer_id = a?.customer.id
    ;(db.rows('customers').find((c) => c.id === b?.customer.id) as unknown as CustomerRow).merged_into = a!.customer.id
    const again = await resolveCustomer(db, { phone: '0300 3333333', source: 'api' })
    expect(again?.customer.id).toBe(a?.customer.id)
  })

  it('stitches an anonymous visitor to the profile once they are known', async () => {
    const db = new MemoryDb()
    db.rows('events').push({ id: 'e1', name: 'Product Viewed', anonymous_id: 'anon-1', customer_id: null }, { id: 'e2', name: 'Added to Cart', anonymous_id: 'anon-1', customer_id: null })
    const r = await resolveCustomer(db, { email: 'new@example.com', anonymousId: 'anon-1', source: 'tracking_script' })
    expect(r?.stitchedEvents).toBe(2)
    expect(db.rows('events').every((e) => e.customer_id === r?.customer.id)).toBe(true)
  })

  it('stays anonymous when only an anonymous id is given', async () => {
    const db = new MemoryDb()
    expect(await resolveCustomer(db, { anonymousId: 'anon-9', source: 'tracking_script' })).toBeNull()
  })
})
