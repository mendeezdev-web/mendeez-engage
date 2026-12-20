// Pakistan SMS aggregator adapter with a branded sender ID (MENDEEZ, PTA-registered).
// Aggregators differ; this adapter speaks one small JSON contract (documented in docs/API.md) and is the ONLY
// place to change if the aggregator's API differs.
import type { Env } from '../types'
import { smsInfo } from '../lib/sms'
import { httpFailure, networkFailure, type SendResult } from './types'
import { httpFetch } from '../lib/http'

export async function sendSms(env: Env, toE164: string, text: string, reference: string): Promise<SendResult> {
  try {
    const res = await httpFetch(`${env.SMS_API_URL.replace(/\/$/, '')}/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.SMS_API_KEY}` },
      body: JSON.stringify({
        sender: env.SMS_SENDER_ID, to: toE164.replace(/^\+/, ''), text, unicode: smsInfo(text).encoding === 'Unicode',
        reference, callback_url: `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/api/webhooks/sms`,
      }),
    })
    const body = await res.text()
    if (!res.ok) {
      const r = httpFailure(res.status, body, res.headers.get('retry-after'))
      if (!r.ok && res.status === 400 && /invalid.*(number|msisdn)/i.test(body)) return { ...r, retriable: false, permanent: 'invalid_number' }
      return r
    }
    const j = JSON.parse(body) as { id?: string; message_id?: string }
    const id = j.id ?? j.message_id
    return id ? { ok: true, providerMessageId: String(id), raw: j } : { ok: false, retriable: true, error: 'SMS: no message id in response', ambiguous: true }
  } catch (e) {
    return networkFailure(e)
  }
}

export async function getSmsBalance(env: Env): Promise<number | null> {
  const res = await httpFetch(`${env.SMS_API_URL.replace(/\/$/, '')}/balance`, { headers: { Authorization: `Bearer ${env.SMS_API_KEY}` } })
  if (!res.ok) return null
  const j = (await res.json()) as { balance?: number }
  return typeof j.balance === 'number' ? j.balance : null
}
