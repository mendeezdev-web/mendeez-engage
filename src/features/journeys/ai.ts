import { FLOW_TEMPLATES, getFlowTemplate, templateSettings } from './templates'
import { defaultConfig, mkEdge } from './graph'
import { defaultSettings } from './types'
import type { Cfg, EntryType, FlowEdge, FlowGraph, FlowNode, JourneySettings } from './types'

export interface AiDraft {
  name: string
  type: EntryType
  settings: JourneySettings
  flow: FlowGraph
  summary: string[]
  templateId?: string
}

interface Step { channel: string; minutes: number; couponPct?: number }

const UNIT_MIN: Record<string, number> = { minute: 1, min: 1, hour: 60, hr: 60, day: 1440, week: 10080 }

function parseSteps(prompt: string): Step[] {
  const clauses = prompt.split(/,|;|\bthen\b|\band\b(?=\s+(?:an?\s+|\d+%|whatsapp|email|sms|push))/i)
  const steps: Step[] = []
  let lastChannel = 'whatsapp'
  for (const raw of clauses) {
    const c = raw.toLowerCase()
    const ch = /whatsapp/.test(c) ? 'whatsapp' : /e-?mail/.test(c) ? 'email' : /\bsms\b|text message/.test(c) ? 'sms' : /push/.test(c) ? 'push' : undefined
    const pct = c.match(/(\d{1,2})\s*%/)?.[1]
    const code = pct !== undefined || /discount code|coupon/.test(c)
    const t = c.match(/(?:after|at|in)\s+(an?|\d+(?:\.\d+)?)\s*(minute|min|hour|hr|day|week)s?/)
    if (!ch && !code) continue
    if (!t && !ch) continue
    const n = t ? (t[1].startsWith('a') ? 1 : Number(t[1])) : 0
    const minutes = t ? n * UNIT_MIN[t[2]] : 0
    const channel = ch ?? lastChannel
    lastChannel = channel
    steps.push({ channel, minutes, couponPct: code ? Number(pct ?? 10) : undefined })
  }
  return steps.sort((a, b) => a.minutes - b.minutes)
}

const toUnit = (min: number): { amount: number; unit: string } =>
  min % 1440 === 0 ? { amount: min / 1440, unit: 'days' } : min % 60 === 0 ? { amount: min / 60, unit: 'hours' } : { amount: min, unit: 'minutes' }

function triggerGuess(p: string): { event: string; name: string; context: string; type: EntryType } {
  if (/abandon\w*\s+cart|cart\s+abandon|left .*cart|added to cart/.test(p)) return { event: 'Added to Cart', name: 'Abandoned cart', context: 'cart', type: 'event' }
  if (/checkout/.test(p)) return { event: 'Checkout Started', name: 'Abandoned checkout', context: 'checkout', type: 'event' }
  if (/browse|viewed/.test(p)) return { event: 'Product Viewed', name: 'Browse abandonment', context: 'browse', type: 'event' }
  if (/welcome|new subscriber|sign.?up/.test(p)) return { event: 'Signed Up', name: 'Welcome', context: 'welcome', type: 'event' }
  if (/back in stock/.test(p)) return { event: 'Back in Stock', name: 'Back in stock', context: 'stock', type: 'event' }
  if (/price drop/.test(p)) return { event: 'Product Price Dropped', name: 'Price drop', context: 'price', type: 'event' }
  if (/win.?back|lapsed|haven.t (ordered|bought|purchased)/.test(p)) return { event: 'Complete Order', name: 'Win-back', context: 'winback', type: 'periodic' }
  return { event: 'Added to Cart', name: 'New journey', context: 'generic', type: 'event' }
}

function bodyFor(ctx: string, channel: string, pct?: number): { body: string; subject?: string } {
  if (pct !== undefined) {
    return {
      body: `Last chance, {{name}}! Use {{discount_code}} for ${pct}% off${ctx === 'cart' ? ' your cart' : ''}. Valid for 48 hours.`,
      subject: `${pct}% off, just for you`,
    }
  }
  const lines: Record<string, string> = {
    cart: 'Hi {{name}}, you left {{product}} in your cart. Complete your order: {{cart_link}}',
    checkout: 'Hi {{name}}, your checkout is almost done. Finish your order: {{checkout_link}}',
    browse: 'Still thinking about {{product}}? Here it is again: {{product_link}}',
    welcome: 'Welcome to Mendeez, {{name}}! Browse the new collection: {{shop_link}}',
    stock: 'Good news {{name}}, {{product}} is back in stock: {{product_link}}',
    price: '{{product}} just dropped in price: {{product_link}}',
    winback: 'We miss you, {{name}}! Come back and see what is new: {{shop_link}}',
    generic: 'Hi {{name}}, we have something for you: {{shop_link}}',
  }
  const body = lines[ctx] ?? lines.generic
  return { body: channel === 'sms' ? `MENDEEZ: ${body} Reply STOP to unsubscribe` : body, subject: ctx === 'cart' ? 'Your cart is waiting' : 'A message from Mendeez' }
}

/** Simulates the AI journey drafter: turns a plain-words prompt into a draft journey. */
export function draftJourneyFromPrompt(prompt: string): AiDraft {
  const p = prompt.toLowerCase()
  const guess = triggerGuess(p)
  const steps = parseSteps(prompt)
  const stopOnOrder = /haven.t (bought|ordered|purchased)|still haven|unless|if they (don.t|do not|have not)/.test(p) || ['cart', 'checkout', 'browse', 'winback', 'welcome'].includes(guess.context)

  // No clear steps: fall back to the closest ready-made template.
  if (!steps.length) {
    const map: Record<string, string> = { cart: 'abandoned-cart', checkout: 'abandoned-checkout', browse: 'browse-abandonment', welcome: 'welcome', stock: 'back-in-stock', price: 'price-drop', winback: 'winback-series' }
    const t = getFlowTemplate(map[guess.context] ?? '') ?? FLOW_TEMPLATES[5]
    return {
      name: `${t.name} (assistant draft)`, type: t.type, settings: templateSettings(t), flow: t.build(), templateId: t.id,
      summary: [guess.context === 'generic' ? `Could not tell what you want to automate, so this starts from the "${t.name}" template.` : `Recognised this as "${t.name}" and started from the ready-made flow.`, `Trigger: ${t.trigger}`, `Messages: ${t.messages}`, 'Add timings such as "WhatsApp after 1 hour" to your prompt to customise the steps.'],
    }
  }

  const nodes: FlowNode[] = []
  const edges: FlowEdge[] = []
  const mk = (id: string, type: FlowNode['type'], config: Cfg = {}) => nodes.push({ id, type, config: { ...defaultConfig(type), ...config } })
  mk('t', 'trigger', guess.context === 'winback'
    ? { label: 'No order in 60+ days', kind: 'segment', segmentName: 'No order in 60+ days' }
    : { label: guess.event, kind: 'event', event: guess.event })
  mk('x', 'exit', { label: 'Exit', reason: stopOnOrder ? 'Ordered or sequence finished' : '' })
  let prev = 't'
  let prevHandle = 'out'
  let prevMin = 0
  const summary: string[] = [`Trigger: ${guess.type === 'periodic' ? 'segment entered on schedule' : guess.event}`]
  steps.forEach((s, i) => {
    const delta = s.minutes - prevMin
    prevMin = s.minutes
    if (delta > 0) {
      const { amount, unit } = toUnit(delta)
      const wid = `w${i + 1}`
      if (stopOnOrder) {
        mk(wid, 'wait-event', { label: `Wait ${amount} ${unit} for order`, event: 'Complete Order', amount, unit })
        edges.push(mkEdge(prev, wid, prevHandle), mkEdge(wid, 'x', 'yes'))
        prev = wid; prevHandle = 'no'
      } else {
        mk(wid, 'wait', { label: `Wait ${amount} ${unit}`, mode: 'duration', amount, unit })
        edges.push(mkEdge(prev, wid, prevHandle))
        prev = wid; prevHandle = 'out'
      }
    }
    const sid = `s${i + 1}`
    const { body, subject } = bodyFor(guess.context, s.channel, s.couponPct)
    mk(sid, 'send', {
      label: s.couponPct !== undefined ? `${s.channel === 'email' ? 'Email' : 'Message'}: ${s.couponPct}% discount code` : `${({ whatsapp: 'WhatsApp', email: 'Email', sms: 'SMS', push: 'Push' } as Record<string, string>)[s.channel]} reminder`,
      channel: s.channel, body, subject: s.channel === 'email' ? subject : '',
      ...(s.couponPct !== undefined ? { coupon: { code: 'unique per customer', offer: `${s.couponPct}% off`, expiryHours: 48 } } : {}),
    })
    edges.push(mkEdge(prev, sid, prevHandle))
    prev = sid; prevHandle = 'out'
    const { amount, unit } = toUnit(Math.max(s.minutes, 1))
    summary.push(`${s.minutes === 0 ? 'Immediately' : `After ${amount} ${amount === 1 ? unit.replace(/s$/, '') : unit}`}: ${s.channel} ${s.couponPct !== undefined ? `with a ${s.couponPct}% discount code` : 'message'}${stopOnOrder ? ' (only if they have not ordered)' : ''}`)
  })
  edges.push(mkEdge(prev, 'x', prevHandle))
  const base = defaultSettings(guess.type)
  const settings: JourneySettings = {
    ...base, event: guess.event, goalEvent: 'Complete Order', goalWindowAmount: 3, goalWindowUnit: 'days',
    exitEvents: stopOnOrder ? ['Complete Order'] : [], exitOnGoal: stopOnOrder,
    ...(guess.type === 'periodic' ? { periodicFreq: 'daily' as const, periodicTime: '12:00', segmentMode: 'saved' as const, segmentId: 's10' } : {}),
  }
  summary.push('Goal: Complete Order within 3 days. Quiet hours 10 pm to 9 am. All steps marked as assistant drafts.')
  return { name: `${guess.name} (assistant draft)`, type: guess.type, settings, flow: { nodes, edges }, summary }
}
