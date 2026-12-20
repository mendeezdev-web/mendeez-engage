// Event ingestion (idempotent, SQL function ingest_event) + Standard event names.
import type { Db } from '../db/rest'

export const EVENT = {
  pageViewed: 'Page Viewed',
  productViewed: 'Product Viewed',
  collectionViewed: 'Collection Viewed',
  searched: 'Searched',
  addedToCart: 'Added to Cart',
  removedFromCart: 'Removed from Cart',
  checkoutStarted: 'Checkout Started',
  completeOrder: 'Complete Order',
  orderStageChanged: 'Order Stage Changed',
  signedUp: 'Signed Up',
  subscribed: 'Subscribed',
  messageSent: 'Message Sent',
  messageDelivered: 'Message Delivered',
  messageOpened: 'Message Opened',
  messageClicked: 'Message Clicked',
  messageReplied: 'Message Replied',
  messageUnsubscribed: 'Message Unsubscribed',
} as const

export interface TrackedEvent {
  name: string
  customerId?: string | null
  anonymousId?: string | null
  properties?: Record<string, unknown>
  occurredAt?: Date | string
  source: string
  sessionId?: string | null
  url?: string | null
  idempotencyKey?: string | null
}

/** Returns the event id, or null when the idempotency key was already seen (duplicate delivery). */
export async function recordEvent(db: Db, e: TrackedEvent): Promise<string | null> {
  const id = await db.rpc<string | null>('ingest_event', {
    p: {
      name: e.name, customer_id: e.customerId ?? null, anonymous_id: e.anonymousId ?? null,
      occurred_at: e.occurredAt ? new Date(e.occurredAt).toISOString() : new Date().toISOString(),
      source: e.source, session_id: e.sessionId ?? null, url: e.url ?? null,
      properties: e.properties ?? {}, idempotency_key: e.idempotencyKey ?? null,
    },
  })
  return id
}
