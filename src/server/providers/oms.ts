// OMS client: tags + time-stamped notes on orders, written to the OMS alongside the team's comments.
// Contract (see docs/API.md "OMS contract"): POST {OMS_BASE_URL}/orders/{ref}/tags {tag} and /notes {note, author, at}.
import type { Env } from '../types'
import { httpFetch } from '../lib/http'

export async function omsAddTag(env: Env, orderRef: string, tag: string): Promise<void> {
  const res = await httpFetch(`${env.OMS_BASE_URL.replace(/\/$/, '')}/orders/${encodeURIComponent(orderRef)}/tags`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Key': env.OMS_API_KEY }, body: JSON.stringify({ tag, source: 'mendeez-engage' }),
  })
  if (!res.ok) throw new Error(`OMS tag ${res.status}: ${(await res.text()).slice(0, 200)}`)
}

export async function omsAddNote(env: Env, orderRef: string, note: string, at: Date): Promise<void> {
  const res = await httpFetch(`${env.OMS_BASE_URL.replace(/\/$/, '')}/orders/${encodeURIComponent(orderRef)}/notes`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Key': env.OMS_API_KEY },
    body: JSON.stringify({ note, author: 'Mendeez Engage', at: at.toISOString() }),
  })
  if (!res.ok) throw new Error(`OMS note ${res.status}: ${(await res.text()).slice(0, 200)}`)
}
