// Facebook Messenger and Instagram DM replies (Meta Messenger Platform Send API) + the sender registry for the reply-only channels.
//
//   POST https://graph.facebook.com/<version>/me/messages            (Messenger, and Instagram unless IG_BUSINESS_ACCOUNT_ID is set)
//   POST https://graph.facebook.com/<version>/<IG_BUSINESS_ACCOUNT_ID>/messages   (Instagram)
//   Authorization: Bearer <META_PAGE_ACCESS_TOKEN>   { recipient: { id }, messaging_type: 'RESPONSE', message: { text } }
//
// Only a reply inside the 24-hour window after the customer's last message is allowed (messaging_type RESPONSE). The 7-day HUMAN_AGENT tag is
// deliberately not used. The window is checked again here at send time, from the conversation, because the queue can delay a message.
// `fetch` is injectable so tests never reach Meta.
import type { Db } from '../db/rest'
import type { Env, MessageRow } from '../types'
import { serviceWindowOpen } from '../core/gate'
import { httpFetch } from '../lib/http'
import { httpFailure, networkFailure, type SendResult } from './types'

export type MetaSocialChannel = 'instagram' | 'messenger'
export interface MetaDeps { fetch?: (url: string, init: RequestInit) => Promise<Response> }

export const SOCIAL_WINDOW_HOURS = 24
export const graphBase = (env: Env) => `https://graph.facebook.com/${env.WA_GRAPH_VERSION || 'v22.0'}`
const doFetch = (deps: MetaDeps | undefined, url: string, init: RequestInit): Promise<Response> => (deps?.fetch ? deps.fetch(url, init) : httpFetch(url, init))
const auth = (env: Env) => ({ Authorization: `Bearer ${env.META_PAGE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' })

/** The endpoint a reply on this channel is POSTed to. */
export function sendUrl(env: Env, channel: MetaSocialChannel): string {
  return channel === 'instagram' && env.IG_BUSINESS_ACCOUNT_ID ? `${graphBase(env)}/${env.IG_BUSINESS_ACCOUNT_ID}/messages` : `${graphBase(env)}/me/messages`
}

/** Meta error codes that will never succeed on retry vs. ones that will. */
export function classifyMetaError(code: number | undefined, subcode: number | undefined, status: number, message: string): SendResult {
  const error = `Meta ${code ?? status}${subcode ? `/${subcode}` : ''}: ${message}`
  if (subcode === 2018278 || (code === 10 && /window|allowed/i.test(message))) return { ok: false, retriable: false, error, code, permanent: 'policy' } // outside the 24-hour window
  if (code === 190 || code === 102 || code === 200 || (code !== undefined && code >= 200 && code < 300) || code === 10 || code === 551) return { ok: false, retriable: false, error, code } // token / permission / person unavailable
  if (code === 4 || code === 17 || code === 32 || code === 613 || code === 368 || code === 80006 || code === 2 || code === 1 || status === 429 || status >= 500) return { ok: false, retriable: true, error, code } // rate limit / transient
  return { ok: false, retriable: false, error, code }
}

export async function sendMetaText(env: Env, channel: MetaSocialChannel, to: string, text: string, deps?: MetaDeps): Promise<SendResult> {
  try {
    const res = await doFetch(deps, sendUrl(env, channel), { method: 'POST', headers: auth(env), body: JSON.stringify({ recipient: { id: to }, messaging_type: 'RESPONSE', message: { text } }) })
    const body = await res.text()
    if (!res.ok) {
      try {
        const j = JSON.parse(body) as { error?: { code?: number; error_subcode?: number; message?: string } }
        return classifyMetaError(j.error?.code, j.error?.error_subcode, res.status, j.error?.message ?? body.slice(0, 200))
      } catch {
        return httpFailure(res.status, body, res.headers.get('retry-after'))
      }
    }
    const id = (JSON.parse(body) as { message_id?: string }).message_id
    return id ? { ok: true, providerMessageId: id } : { ok: false, retriable: true, error: 'Meta: no message id in response', ambiguous: true }
  } catch (e) {
    return networkFailure(e)
  }
}

/** Display name of the sender, or null. One cheap call; every failure is swallowed (a missing name must never drop a customer's message). */
export async function fetchMetaProfileName(env: Env, channel: MetaSocialChannel, id: string, deps?: MetaDeps): Promise<string | null> {
  if (!env.META_PAGE_ACCESS_TOKEN) return null
  try {
    const fields = channel === 'instagram' ? 'name,username' : 'name,first_name,last_name'
    const res = await doFetch(deps, `${graphBase(env)}/${encodeURIComponent(id)}?fields=${fields}`, { headers: { Authorization: `Bearer ${env.META_PAGE_ACCESS_TOKEN}` } })
    if (!res.ok) return null
    const j = (await res.json()) as { name?: string; username?: string; first_name?: string; last_name?: string }
    const name = j.name || [j.first_name, j.last_name].filter(Boolean).join(' ') || j.username || ''
    return name.trim().slice(0, 200) || null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- sender registry (src/server/core/send.ts dispatch)
export type ReplyOnlySender = (env: Env, db: Db, msg: MessageRow, now: Date, deps?: MetaDeps) => Promise<SendResult>

async function sendSocial(env: Env, db: Db, msg: MessageRow, now: Date, deps?: MetaDeps): Promise<SendResult> {
  const channel = msg.channel as unknown as MetaSocialChannel
  const to = msg.to_address
  const text = String((msg.payload as { text?: unknown }).text ?? '')
  if (!to || !text) return { ok: false, retriable: false, error: 'no recipient or text' }
  if (msg.purpose !== 'transactional' || msg.purpose_tag !== 'service_reply') return { ok: false, retriable: false, error: `${msg.channel} is reply-only: marketing is never sent here`, permanent: 'policy' }
  // the 24-hour window, from the customer's newest message on this thread (any conversation of it, open or closed)
  const thread = await db.select<{ last_inbound_at: string | null }>('conversations', { where: { channel: msg.channel, external_id: to }, columns: 'last_inbound_at', order: ['last_inbound_at', 'desc'], limit: 1 })
  if (!serviceWindowOpen(thread[0]?.last_inbound_at, now, SOCIAL_WINDOW_HOURS)) {
    return { ok: false, retriable: false, error: `outside the ${SOCIAL_WINDOW_HOURS}-hour window: the customer has not written in the last ${SOCIAL_WINDOW_HOURS} hours`, permanent: 'policy' }
  }
  if (!env.META_PAGE_ACCESS_TOKEN) return { ok: false, retriable: false, error: 'META_PAGE_ACCESS_TOKEN is not set' }
  return sendMetaText(env, channel, to, text, deps)
}

/** Channels that are replied to outside the marketing pipeline (customer writes first). Live chat has no entry: its replies are polled by the browser. */
export const REPLY_ONLY_SENDERS: Record<string, ReplyOnlySender> = { instagram: sendSocial, messenger: sendSocial }
