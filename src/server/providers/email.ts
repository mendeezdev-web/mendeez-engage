// Email adapter: Resend or Amazon SES (v2 API), selected with EMAIL_PROVIDER. Sends from our own verified domain only.
import type { Env } from '../types'
import { signAwsRequest } from '../lib/sigv4'
import { httpFailure, networkFailure, type SendResult } from './types'
import { httpFetch } from '../lib/http'

export interface EmailMessage {
  fromName: string
  /** Only the part before the @ is configurable: the domain is fixed (SPF / DKIM / DMARC are set up for it). */
  fromLocal: string
  to: string
  subject: string
  html: string
  text?: string
  /** Unsubscribe URL -> List-Unsubscribe + one-click header (required by Gmail / Yahoo bulk sender rules). */
  unsubscribeUrl?: string
  idempotencyKey: string
  tags?: Record<string, string>
}

export function fromAddress(env: Env, name: string, local: string): string {
  const safeLocal = local.replace(/@.*$/, '').replace(/[^a-z0-9._+-]/gi, '').toLowerCase() || 'hello'
  return `${name.replace(/["<>]/g, '')} <${safeLocal}@${env.EMAIL_FROM_DOMAIN}>`
}

export async function sendEmail(env: Env, m: EmailMessage): Promise<SendResult> {
  const from = fromAddress(env, m.fromName, m.fromLocal)
  const headers: Record<string, string> = m.unsubscribeUrl
    ? { 'List-Unsubscribe': `<${m.unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }
    : {}
  try {
    if (env.EMAIL_PROVIDER === 'ses') {
      const host = `email.${env.SES_REGION}.amazonaws.com`
      const body = JSON.stringify({
        FromEmailAddress: from,
        Destination: { ToAddresses: [m.to] },
        Content: { Simple: { Subject: { Data: m.subject, Charset: 'UTF-8' }, Body: { Html: { Data: m.html, Charset: 'UTF-8' }, ...(m.text ? { Text: { Data: m.text, Charset: 'UTF-8' } } : {}) },
          Headers: Object.entries(headers).map(([Name, Value]) => ({ Name, Value })) } },
        EmailTags: Object.entries(m.tags ?? {}).map(([Name, Value]) => ({ Name, Value })),
        ConfigurationSetName: 'mendeez-engage',
      })
      const signed = await signAwsRequest({ method: 'POST', host, path: '/v2/email/outbound-emails', region: env.SES_REGION, service: 'ses', body, accessKeyId: env.SES_ACCESS_KEY_ID, secretAccessKey: env.SES_SECRET_ACCESS_KEY })
      const res = await httpFetch(`https://${host}/v2/email/outbound-emails`, { method: 'POST', headers: signed, body })
      const text = await res.text()
      if (!res.ok) return /MessageRejected|InvalidParameter/.test(text) ? { ok: false, retriable: false, error: `SES: ${text.slice(0, 200)}`, permanent: 'policy' } : httpFailure(res.status, text)
      const j = JSON.parse(text) as { MessageId: string }
      return { ok: true, providerMessageId: j.MessageId }
    }
    const res = await httpFetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': m.idempotencyKey },
      body: JSON.stringify({ from, to: [m.to], subject: m.subject, html: m.html, ...(m.text ? { text: m.text } : {}), headers, tags: Object.entries(m.tags ?? {}).map(([name, value]) => ({ name, value })) }),
    })
    const text = await res.text()
    if (!res.ok) return res.status === 422 || res.status === 400 ? { ok: false, retriable: false, error: `Resend: ${text.slice(0, 200)}`, permanent: 'policy' } : httpFailure(res.status, text, res.headers.get('retry-after'))
    return { ok: true, providerMessageId: (JSON.parse(text) as { id: string }).id }
  } catch (e) {
    return networkFailure(e)
  }
}
