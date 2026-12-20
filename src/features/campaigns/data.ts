// Campaign-area types, constants, helpers and a tiny in-memory store (shared by list, wizard and report).
import { MESSAGE_COST, RULE_DEFAULTS } from '@/data/rates'
import { useMemo, useSyncExternalStore } from 'react'
import { segmentStats, useSegmentDefs } from '@/features/audience/store'
import { ruleText as audienceRuleText } from '@/features/audience/rules'
import { campaigns as seedCampaigns, segments as seedSegments, templates as seedTemplates } from '@/data/mock'
import type { Campaign, CampaignStatus, CampaignType, Channel, Segment, Template } from '@/data/types'
import { TODAY_ISO } from '@/lib/dates'

/* ------------------------------------------------------------------ constants */


export const typeMeta: Record<CampaignType, { label: string; short: string; description: string }> = {
  'one-time': { label: 'One time', short: 'One time', description: 'Send once, to a segment, at a set date and time.' },
  event: { label: 'Event triggered', short: 'Event triggered', description: 'Send to each customer when they do something: an order, a cart, a status change in the OMS.' },
  periodic: { label: 'Periodic', short: 'Periodic', description: 'Send again and again on a schedule (daily, weekly or custom) to whoever matches the segment at that moment.' },
}

export const MERGE_TAGS = [
  { tag: '{{name}}', label: 'First name', field: 'Customer name', sample: 'Ayesha' },
  { tag: '{{city}}', label: 'City', field: 'City', sample: 'Lahore' },
  { tag: '{{last_product}}', label: 'Last product bought', field: 'Last product bought', sample: 'Winter Embroidered Kurta' },
  { tag: '{{order_no}}', label: 'Order number', field: 'Order number', sample: 'MZ-48213' },
  { tag: '{{order_total}}', label: 'Order total', field: 'Order total', sample: 'Rs 5,900' },
  { tag: '{{tracking_link}}', label: 'Tracking link', field: 'Tracking link', sample: 'mdz.pk/t/x7Qa' },
  { tag: '{{discount_code}}', label: 'Discount code', field: 'Discount code', sample: 'MZ15-A8K2' },
  { tag: '{{link}}', label: 'Short link', field: 'Product link', sample: 'mdz.pk/w3Kd' },
] as const

export function fillMergeTags(text: string): string {
  let out = text
  for (const m of MERGE_TAGS) out = out.split(m.tag).join(m.sample)
  return out
}

export const TIME_ZONES = ['Asia/Karachi', 'Asia/Dubai', 'Asia/Riyadh', 'Europe/London', 'America/New_York']

export const EVENT_NAMES = ['Complete Order', 'Added to Cart', 'Checkout Started', 'Product Viewed', 'Signed Up', 'Order Stage Changed']
export const EVENT_PROP_OPTIONS: Record<string, string[]> = {
  'Complete Order': ['total', 'discount', 'payment_method', 'city', 'categories'],
  'Added to Cart': ['product', 'price', 'quantity', 'cart_total'],
  'Checkout Started': ['cart_total', 'items'],
  'Product Viewed': ['product', 'category', 'collection', 'price'],
  'Signed Up': ['source'],
  'Order Stage Changed': ['stage', 'order_id'],
}
export const REVENUE_FIELDS: Record<string, string[]> = {
  'Complete Order': ['total', 'total - discount', 'subtotal'],
  'Added to Cart': ['cart_total'],
  'Checkout Started': ['cart_total'],
  'Product Viewed': ['price'],
  'Signed Up': [],
  'Order Stage Changed': [],
}
export const PROP_OPERATORS = ['is', 'is not', 'is greater than', 'is less than', 'contains']

export { MESSAGE_COST }

export { RULE_DEFAULTS }
export const APPROVAL_THRESHOLD_DEFAULT = RULE_DEFAULTS.approvalThreshold
export const SENDER_ID = 'MENDEEZ'
export const OPT_OUT_LINE = 'Reply STOP to unsubscribe'
export const EMAIL_DOMAIN = '@mendeez.com'

export const WARMUP = { stage: 'Stage 2 of 5', label: 'Almost full speed', perMinute: 200, nextPerMinute: 300, remaining: 392_486 }

/* ------------------------------------------------------------------ SMS helpers */

export function isUrdu(text: string): boolean {
  return /[\u0600-\u06FF]/.test(text)
}

/** The SMS as the customer receives it: merge tags filled, links shortened. */
export function smsBody(text: string): string {
  return fillMergeTags(text).replace(/https?:\/\/\S+/g, 'mdz.pk/aB3dE')
}

export function smsStats(text: string, withOptOut: boolean) {
  const body = smsBody(text)
  const full = withOptOut ? `${body}${body ? ' ' : ''}${OPT_OUT_LINE}` : body
  // Any character outside plain ASCII (Urdu, emoji, curly quotes, dashes) switches the whole SMS to Unicode.
  const unicode = /[^\x00-\x7F]/.test(full)
  const perPart = unicode ? 70 : 160
  const perPartMulti = unicode ? 67 : 153
  const chars = full.length
  const parts = chars === 0 ? 0 : chars <= perPart ? 1 : Math.ceil(chars / perPartMulti)
  return { chars, parts, perPart, unicode, urdu: isUrdu(full), full }
}

/* ------------------------------------------------------------------ wizard state */

export interface GoalProperty {
  id: string
  name: string
  op: string
  value: string
}

export interface Goal {
  id: string
  event: string
  props: GoalProperty[]
  revenueField: string
}

export interface PushAction {
  label: string
  url: string
}

export type TriggerKind = 'arrival' | 'seconds' | 'scroll' | 'exit' | 'pages' | 'cart'

export interface CampaignDraft {
  name: string
  channel: Channel
  type: CampaignType | null
  segment: { segmentId: string; smartSend: boolean }
  goals: { goals: Goal[]; viewDays: number; clickDays: number }
  content: {
    templateId: string
    email: { fromName: string; fromLocal: string; subject: string; preheader: string; voucher: boolean; voucherExpiryDays: number }
    sms: { text: string; optOut: boolean; testNumbers: string }
    whatsapp: { templateId: string; vars: Record<string, { field: string; fallback: string }>; testNumbers: string; smsFallback: boolean }
    push: {
      title: string; message: string; icon: string; image: string; link: string
      actions: PushAction[]; expiryHours: number; softPrompt: boolean; promptText: string; promptPages: string; promptDelay: number
      browser: 'chrome-windows' | 'chrome-mac' | 'chrome-android'
    }
    popup: {
      popupName: string; format: string
      trigger: TriggerKind; triggerValue: number
      pages: string; pageUrls: string
      visitors: { newOrReturning: string; loggedIn: string; segmentId: string; device: string; source: string }
      frequency: string; frequencyDays: number; stopAfterSignup: boolean; stopAfterCloses: number
      afterSignup: { createProfile: boolean; showCode: boolean; sendWhatsApp: boolean; sendSms: boolean; sendEmail: boolean; welcomeJourney: boolean }
    }
  }
  schedule: {
    date: string
    time: string
    timeZone: string
    frequencyCap: boolean
    dnd: boolean
    throttle: boolean
    throttlePerHour: number
    // periodic
    repeat: 'daily' | 'weekly' | 'custom'
    weekday: string
    customEveryDays: number
    startDate: string
    endDate: string
    // event triggered
    delayMinutes: number
    triggerEvent: string
    triggerStage: string
    // A/B
    abEnabled: boolean
    abVersions: number
    abSplit: number // % of audience for the test
    abWinner: 'clicks' | 'revenue'
    abVariants: string[]
    approvalThreshold: number
  }
}

export function emptyDraft(channel: Channel): CampaignDraft {
  return {
    name: 'Untitled campaign',
    channel,
    type: null,
    segment: { segmentId: '', smartSend: true },
    goals: {
      goals: [{ id: 'g1', event: 'Complete Order', props: [], revenueField: 'total' }],
      viewDays: 1,
      clickDays: 7,
    },
    content: {
      templateId: '',
      email: { fromName: 'Mendeez', fromLocal: 'hello', subject: '', preheader: '', voucher: false, voucherExpiryDays: 5 },
      sms: { text: '', optOut: true, testNumbers: '' },
      whatsapp: { templateId: '', vars: {}, testNumbers: '', smsFallback: true },
      push: {
        title: '', message: '', icon: 'Mendeez logo (default)', image: '', link: 'https://mendeez.com/collections/new',
        actions: [], expiryHours: 24, softPrompt: true, promptText: 'Get notified about new arrivals and sales',
        promptPages: 'All pages', promptDelay: 10, browser: 'chrome-windows',
      },
      popup: {
        popupName: '', format: 'Centre pop-up', trigger: 'seconds', triggerValue: 5, pages: 'All pages', pageUrls: '',
        visitors: { newOrReturning: 'Any', loggedIn: 'Any', segmentId: '', device: 'Any', source: 'Any' },
        frequency: 'Once per visitor', frequencyDays: 7, stopAfterSignup: true, stopAfterCloses: 3,
        afterSignup: { createProfile: true, showCode: true, sendWhatsApp: true, sendSms: false, sendEmail: false, welcomeJourney: true },
      },
    },
    schedule: {
      date: '', time: '18:55', timeZone: 'Asia/Karachi', frequencyCap: true, dnd: true, throttle: false, throttlePerHour: 5000,
      repeat: 'weekly', weekday: 'Friday', customEveryDays: 3, startDate: '', endDate: '', delayMinutes: 0, triggerEvent: '', triggerStage: 'Shipped',
      abEnabled: false, abVersions: 2, abSplit: 20, abWinner: 'clicks', abVariants: ['', '', '', ''],
      approvalThreshold: APPROVAL_THRESHOLD_DEFAULT,
    },
  }
}

/** Events that can trigger an event-based email, SMS, WhatsApp or push campaign. */
export const TRIGGER_EVENTS = ['Complete Order', 'Added to Cart', 'Checkout Started', 'Order Stage Changed', 'Signed Up'] as const
export const ORDER_STAGES = ['Confirmed', 'Packed', 'Shipped', 'Out for delivery', 'Delivered', 'Returned', 'Cancelled']

export function triggerLabel(s: CampaignDraft['schedule']): string {
  if (!s.triggerEvent) return ''
  return s.triggerEvent === 'Order Stage Changed' ? `${s.triggerEvent}: ${s.triggerStage}` : s.triggerEvent
}

export const STEPS = ['Segment', 'Goals', 'Content', 'Schedule', 'Review'] as const

/* ------------------------------------------------------------------ segments & templates */

export function getSegment(id: string, extra: Segment[] = []): Segment | undefined {
  return [...extra, ...seedSegments].find((s) => s.id === id)
}

export function reachFor(segment: Segment | undefined, channel: Channel): number {
  if (!segment) return 0
  if (channel === 'popup') return Math.round(segment.size * 6) // visitors who match, per month
  return segment.reach[channel]
}

export function reachLabel(channel: Channel): string {
  switch (channel) {
    case 'whatsapp': return 'customers with a valid WhatsApp number and WhatsApp opt-in'
    case 'sms': return 'customers with a valid mobile number and SMS opt-in'
    case 'email': return 'customers with an email address and email opt-in'
    case 'push': return 'customers who allowed browser notifications on our website'
    case 'popup': return 'estimated monthly site visitors matching this segment'
  }
}

export const extraTemplates: Template[] = [
  { id: 'tp7', name: 'Back in Stock', channel: 'whatsapp', folder: 'Campaigns', language: 'English', status: 'approved', preview: 'Hi {{name}}, {{last_product}} is back in stock. Shop now: {{link}}', updatedAt: '2026-12-05' },
  { id: 'tp8', name: 'Eid Collection', channel: 'whatsapp', folder: 'Campaigns', language: 'English', status: 'approved', preview: 'Eid Mubarak {{name}}! Our festive collection is live with {{discount_code}} for 10% off.', updatedAt: '2026-12-08' },
  { id: 'tp9', name: 'Winter Sale', channel: 'email', folder: 'Campaigns', language: 'English', subject: 'Winter sale: up to 40% off', preview: 'Warm picks for every wardrobe', updatedAt: '2026-12-01' },
  { id: 'tp10', name: 'Welcome Series 1', channel: 'email', folder: 'Journeys', language: 'English', subject: 'Welcome to Mendeez, {{name}}', preview: 'Here is 10% off your first order', updatedAt: '2026-11-12' },
  { id: 'tp11', name: 'Flash Sale 24h', channel: 'sms', folder: 'Campaigns', language: 'English', preview: 'MENDEEZ: Flash sale ends tonight! Use {{discount_code}} at {{link}} Reply STOP to unsubscribe', updatedAt: '2026-11-25' },
  { id: 'tp12', name: 'Roman Urdu Offer', channel: 'sms', folder: 'Campaigns', language: 'English', preview: 'Assalam o Alaikum {{name}}, naye winter kurtay aa gaye hain. Abhi order karein {{link}}', updatedAt: '2026-11-30' },
  { id: 'tp13', name: 'Urdu Offer', channel: 'sms', folder: 'Campaigns', language: 'Urdu', preview: 'سردیوں کی نئی کلیکشن آ گئی ہے۔ ابھی آرڈر کریں {{link}}', updatedAt: '2026-11-30' },
  { id: 'tp14', name: 'New Arrivals Push', channel: 'push', folder: 'Campaigns', language: 'English', preview: 'New arrivals are here: shop the winter collection', updatedAt: '2026-12-02' },
  { id: 'tp15', name: 'Cart Reminder Push', channel: 'push', folder: 'Journeys', language: 'English', preview: 'You left something in your cart', updatedAt: '2026-11-28' },
  { id: 'tp16', name: 'Exit Intent 15%', channel: 'popup', folder: 'Acquisition', language: 'English', preview: 'Wait! Take 15% off before you go', updatedAt: '2026-11-15' },
  { id: 'tp17', name: 'Slide-in Newsletter', channel: 'popup', folder: 'Acquisition', language: 'English', preview: 'Join the list for early access to sales', updatedAt: '2026-11-18' },
]

export function allTemplatesFor(channel: Channel): Template[] {
  return [...seedTemplates, ...extraTemplates].filter((t) => t.channel === channel)
}

export function getTemplate(id: string): Template | undefined {
  return [...seedTemplates, ...extraTemplates].find((t) => t.id === id)
}

/** Variables used in a WhatsApp template body, e.g. {{name}}. */
export function templateVars(body: string): string[] {
  const found = body.match(/\{\{[a-z_]+\}\}/g) ?? []
  return Array.from(new Set(found))
}

export const VARIABLE_FIELDS = MERGE_TAGS.map((m) => m.field)
export const VARIABLE_FIELD_BY_TAG: Record<string, string> = { ...Object.fromEntries(MERGE_TAGS.map((m) => [m.tag, m.field])), '{{total}}': 'Order total' }
export const VARIABLE_SAMPLE: Record<string, string> = Object.fromEntries(MERGE_TAGS.map((m) => [m.field, m.sample]))

/* ------------------------------------------------------------------ date helpers (no Date parsing for display) */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function isValidDateStr(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (!m) return false
  const y = +m[1], mo = +m[2], d = +m[3]
  if (mo < 1 || mo > 12 || d < 1) return false
  const dim = [31, y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1]
  return d <= dim
}

export function isValidTimeStr(s: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(s)
}

export function fmtDate(s: string): string {
  if (!isValidDateStr(s)) return ''
  const [y, m, d] = s.split('-')
  return `${d}-${MONTHS[+m - 1]}-${y}`
}

export function fmtTime(s: string): string {
  if (!isValidTimeStr(s)) return ''
  const [h, m] = s.split(':').map(Number)
  const ap = h >= 12 ? 'PM' : 'AM'
  const hh = h % 12 === 0 ? 12 : h % 12
  return `${hh}:${String(m).padStart(2, '0')} ${ap}`
}

/** Formats "2026-12-22 18:55" style mock send times, or passes through plain text like "Every Friday 6:00 PM". */
export function fmtSendAt(s?: string): string {
  if (!s) return ''
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/.exec(s)
  if (!m) return s
  return `${fmtDate(m[1])}, ${fmtTime(m[2])}`
}

export function isBeforeToday(s: string): boolean {
  return isValidDateStr(s) && s < TODAY_ISO
}

/* ------------------------------------------------------------------ validation */

export type Errors = Record<string, string>

export function validateStep(step: number, d: CampaignDraft, extraSegments: Segment[] = []): Errors {
  const e: Errors = {}
  if (step === 0) {
    if (!d.segment.segmentId) e.segment = 'Choose a segment to run this campaign on.'
    else if (reachFor(getSegment(d.segment.segmentId, extraSegments), d.channel) === 0) e.segment = 'This segment has no reachable customers on this channel. Choose another segment.'
  }
  if (step === 1) {
    d.goals.goals.forEach((g, i) => {
      if (!g.event) e[`goal-${i}-event`] = 'Choose an event for this goal.'
      g.props.forEach((p, j) => {
        if (!p.name) e[`goal-${i}-prop-${j}-name`] = 'Choose a property.'
        if (!p.value.trim()) e[`goal-${i}-prop-${j}-value`] = 'Value should not be empty.'
      })
    })
    if (!(d.goals.viewDays >= 0 && d.goals.viewDays <= 30)) e.viewDays = 'Enter a number of days between 0 and 30.'
    if (!(d.goals.clickDays >= 1 && d.goals.clickDays <= 30)) e.clickDays = 'Enter a number of days between 1 and 30.'
  }
  if (step === 2) Object.assign(e, validateContent(d))
  if (step === 3) Object.assign(e, validateSchedule(d))
  return e
}

const urlOk = (u: string) => /^https?:\/\/[^\s.]+\.[^\s]+$/.test(u.trim())

export function validateContent(d: CampaignDraft): Errors {
  const e: Errors = {}
  const c = d.content
  switch (d.channel) {
    case 'email': {
      if (!c.email.fromName.trim()) e.fromName = 'From name should not be empty.'
      if (!c.email.fromLocal.trim()) e.fromLocal = 'From email should not be empty.'
      else if (!/^[a-z0-9._-]+$/i.test(c.email.fromLocal.trim())) e.fromLocal = 'Use only letters, numbers, dots, dashes or underscores before the @.'
      if (!c.email.subject.trim()) e.subject = 'Subject should not be empty.'
      else if (c.email.subject.length > 120) e.subject = 'Subject is too long. Keep it under 120 characters.'
      if (c.email.preheader.trim() && c.email.preheader.length > 140) e.preheader = 'Pre-header is too long. Keep it under 140 characters.'
      if (!c.templateId) e.template = 'No content chosen. Select a template or design a new email.'
      break
    }
    case 'sms': {
      if (!c.sms.text.trim()) e.smsText = 'Message should not be empty.'
      else {
        const links = c.sms.text.match(/https?:\/\/\S+/g) ?? []
        if (links.some((l) => !urlOk(l))) e.smsText = 'One of the links in the message is broken. Check the URL.'
      }
      break
    }
    case 'whatsapp': {
      if (!c.whatsapp.templateId) e.template = 'No content chosen. Select an approved WhatsApp template.'
      else {
        const t = getTemplate(c.whatsapp.templateId)
        if (t && t.status !== 'approved') e.template = 'Only templates approved by Meta can be sent.'
        for (const v of templateVars(t?.preview ?? '')) {
          const m = c.whatsapp.vars[v]
          if (!m?.field) e[`var-${v}`] = 'Map this variable to a profile or order field.'
        }
      }
      break
    }
    case 'push': {
      if (!c.push.title.trim()) e.pushTitle = 'Title should not be empty.'
      else if (c.push.title.length > 65) e.pushTitle = 'Title is too long. Keep it under 65 characters.'
      if (!c.push.message.trim()) e.pushMessage = 'Message should not be empty.'
      else if (c.push.message.length > 180) e.pushMessage = 'Message is too long. Keep it under 180 characters.'
      if (!c.push.link.trim()) e.pushLink = 'Click link should not be empty.'
      else if (!urlOk(c.push.link)) e.pushLink = 'This link looks broken. Use a full URL such as https://mendeez.com/sale.'
      c.push.actions.forEach((a, i) => {
        if (!a.label.trim()) e[`pushAction-${i}-label`] = 'Button label should not be empty.'
        if (!urlOk(a.url)) e[`pushAction-${i}-url`] = 'This link looks broken. Use a full URL.'
      })
      if (c.push.image.trim() && !urlOk(c.push.image)) e.pushImage = 'Image URL looks broken. Use a full URL.'
      if (!(c.push.expiryHours >= 1 && c.push.expiryHours <= 672)) e.pushExpiry = 'Expiry must be between 1 and 672 hours.'
      break
    }
    case 'popup': {
      if (!c.popup.popupName.trim()) e.popupName = 'Pop-up name should not be empty.'
      if (!c.templateId) e.template = 'No content chosen. Select a pop-up design or create a new one.'
      if (c.popup.pages === 'Specific URLs' && !c.popup.pageUrls.trim()) e.pageUrls = 'Enter at least one page URL.'
      if ((c.popup.trigger === 'seconds' || c.popup.trigger === 'scroll' || c.popup.trigger === 'pages') && !(c.popup.triggerValue > 0)) e.triggerValue = 'Enter a value greater than 0.'
      if (c.popup.trigger === 'scroll' && c.popup.triggerValue > 100) e.triggerValue = 'Scroll depth cannot be more than 100%.'
      break
    }
  }
  return e
}

export function validateSchedule(d: CampaignDraft): Errors {
  const e: Errors = {}
  const s = d.schedule
  if (!d.type) return e
  if (d.type === 'one-time') {
    if (!s.date) e.date = 'Date should not be empty.'
    else if (!isValidDateStr(s.date)) e.date = 'Enter a valid date.'
    else if (isBeforeToday(s.date)) e.date = 'Date cannot be in the past.'
    if (!s.time) e.time = 'Time should not be empty.'
    else if (!isValidTimeStr(s.time)) e.time = 'Enter a valid time.'
  }
  if (d.type === 'periodic') {
    if (!s.startDate) e.startDate = 'Start date should not be empty.'
    else if (!isValidDateStr(s.startDate)) e.startDate = 'Enter a valid start date.'
    else if (isBeforeToday(s.startDate)) e.startDate = 'Start date cannot be in the past.'
    if (s.endDate) {
      if (!isValidDateStr(s.endDate)) e.endDate = 'Enter a valid end date.'
      else if (isValidDateStr(s.startDate) && s.endDate < s.startDate) e.endDate = 'End date must be after the start date.'
    }
    if (!s.time) e.time = 'Time should not be empty.'
    else if (!isValidTimeStr(s.time)) e.time = 'Enter a valid time.'
    if (s.repeat === 'custom' && !(s.customEveryDays >= 1)) e.customEveryDays = 'Enter 1 or more days.'
  }
  if (d.type === 'event') {
    if (d.channel !== 'popup' && !s.triggerEvent) e.triggerEvent = 'Choose the event that triggers this campaign.'
    if (!(s.delayMinutes >= 0)) e.delayMinutes = 'Delay cannot be negative.'
    if (s.startDate && !isValidDateStr(s.startDate)) e.startDate = 'Enter a valid start date.'
    if (s.endDate) {
      if (!isValidDateStr(s.endDate)) e.endDate = 'Enter a valid end date.'
      else if (isValidDateStr(s.startDate) && s.endDate < s.startDate) e.endDate = 'End date must be after the start date.'
    }
  }
  if (s.throttle && !(s.throttlePerHour >= 100)) e.throttlePerHour = 'Enter a batch size of at least 100 per hour.'
  if (s.abEnabled) {
    for (let i = 0; i < s.abVersions; i++) {
      if (!s.abVariants[i]?.trim()) e[`abVariant-${i}`] = `Version ${String.fromCharCode(65 + i)} should not be empty.`
    }
  }
  if (!(s.approvalThreshold >= 1)) e.approvalThreshold = 'Enter a size of at least 1.'
  return e
}

/** When quiet hours are on and the send time falls inside them, say when it will really go out. */
function heldNote(d: CampaignDraft): string {
  const t = d.schedule.time
  if (!d.schedule.dnd || !isValidTimeStr(t)) return ''
  return t >= '22:00' || t < '09:00' ? ` Quiet hours are on, so it will be held until ${RULE_DEFAULTS.quietTo === '9 am' ? '9:00 AM' : RULE_DEFAULTS.quietTo}.` : ''
}

export function scheduleLine(d: CampaignDraft): string {
  const s = d.schedule
  const zone = s.timeZone
  if (d.type === 'one-time') {
    if (!isValidDateStr(s.date) || !isValidTimeStr(s.time)) return 'Choose a date and time to see when this campaign will be sent.'
    return `This campaign will be sent on ${fmtDate(s.date)} at ${fmtTime(s.time)} (${zone}).${heldNote(d)}`
  }
  if (d.type === 'periodic') {
    if (!isValidDateStr(s.startDate) || !isValidTimeStr(s.time)) return 'Choose a start date and time to see when this campaign will run.'
    const freq = s.repeat === 'daily' ? 'every day' : s.repeat === 'weekly' ? `every ${s.weekday}` : `every ${s.customEveryDays} day${s.customEveryDays === 1 ? '' : 's'}`
    const until = isValidDateStr(s.endDate) ? ` until ${fmtDate(s.endDate)}` : ' with no end date'
    return `This campaign will be sent ${freq} at ${fmtTime(s.time)} (${zone}), starting ${fmtDate(s.startDate)}${until}.${heldNote(d)}`
  }
  const delay = s.delayMinutes > 0 ? `${s.delayMinutes} minute${s.delayMinutes === 1 ? '' : 's'} after` : 'as soon as'
  const from = isValidDateStr(s.startDate) ? ` Active from ${fmtDate(s.startDate)}${isValidDateStr(s.endDate) ? ` to ${fmtDate(s.endDate)}` : ''}.` : ' Active as soon as it is published.'
  return `This campaign will be sent to each customer ${delay} ${s.triggerEvent ? `the ${triggerLabel(s)} event happens` : 'they do the trigger event'}.${from}`
}

export function costEstimate(d: CampaignDraft, audience: number): number {
  switch (d.channel) {
    case 'sms': return Math.round(audience * Math.max(1, smsStats(d.content.sms.text, d.content.sms.optOut).parts) * MESSAGE_COST.smsPart)
    case 'whatsapp': {
      const t = getTemplate(d.content.whatsapp.templateId)
      const utility = t?.folder === 'Orders'
      return Math.round(audience * (utility ? MESSAGE_COST.whatsappUtility : MESSAGE_COST.whatsappMarketing))
    }
    case 'email': return Math.round(audience * MESSAGE_COST.email)
    default: return 0
  }
}

/* ------------------------------------------------------------------ store */

type Listener = () => void
let store: Campaign[] = seedCampaigns
let idCounter = 0
let segmentStore: Segment[] = []
const listeners = new Set<Listener>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: Listener) => { listeners.add(l); return () => { listeners.delete(l) } }

export function useCampaigns(): Campaign[] {
  return useSyncExternalStore(subscribe, () => store, () => seedCampaigns)
}

/** Segments saved in the wizard plus custom segments saved in the Audience segment builder. */
export function useCustomSegments(): Segment[] {
  const local = useSyncExternalStore(subscribe, () => segmentStore, () => EMPTY_SEGMENTS)
  const defs = useSegmentDefs()
  return useMemo(() => {
    const fromAudience: Segment[] = defs.filter((d) => !d.prebuilt).map((d) => {
      const st = segmentStats(d)
      return {
        id: d.id, name: d.name, description: d.description || 'Created in the segment builder',
        rules: d.rules.map((r, i) => (i > 0 ? `${r.join.toUpperCase()} ${audienceRuleText(r)}` : audienceRuleText(r))),
        size: st.total, reach: { email: st.reach.email, sms: st.reach.sms, whatsapp: st.reach.whatsapp, push: st.reach.push },
        trend: st.trend, updatedAt: d.updatedAt,
      }
    })
    return fromAudience.length ? [...local, ...fromAudience] : local
  }, [local, defs])
}
const EMPTY_SEGMENTS: Segment[] = []

export function useCampaign(id: string): Campaign | undefined {
  const all = useCampaigns()
  return all.find((c) => c.id === id)
}

export const campaignActions = {
  add(c: Campaign) { store = [c, ...store]; emit() },
  update(id: string, patch: Partial<Campaign>) { store = store.map((c) => (c.id === id ? { ...c, ...patch } : c)); emit() },
  remove(id: string) { store = store.filter((c) => c.id !== id); emit() },
  approve(id: string) {
    const c = store.find((x) => x.id === id)
    if (c) campaignActions.update(id, { status: c.type === 'event' ? 'active' : 'scheduled', rejectionReason: undefined })
  },
  reject(id: string, reason: string) { campaignActions.update(id, { status: 'draft', rejectionReason: reason }) },
  setStatus(id: string, status: CampaignStatus) { campaignActions.update(id, { status }) },
  /** A paused campaign that never sent goes back to scheduled, not active. */
  resume(id: string) {
    const c = store.find((x) => x.id === id)
    if (c) campaignActions.update(id, { status: c.sent === 0 && c.type !== 'event' ? 'scheduled' : 'active' })
  },
  duplicate(id: string): Campaign | undefined {
    const src = store.find((c) => c.id === id)
    if (!src) return undefined
    const copy: Campaign = {
      ...src, id: `cm-new-${++idCounter}`, name: `Copy of ${src.name}`, status: 'draft', sendAt: undefined,
      createdAt: TODAY_ISO, createdBy: 'Sameer', sent: 0, delivered: 0, opened: 0, clicked: 0, conversions: 0, revenue: 0, cost: 0,
    }
    store = [copy, ...store]
    emit()
    return copy
  },
  addSegment(s: Segment) { segmentStore = [s, ...segmentStore]; emit() },
}

/* Full wizard state per campaign, so a draft can be finished later, an edit starts where it left off and reports read the real settings. */
export interface DraftSnapshot { draft: CampaignDraft; saved: boolean[]; step: number; aiPrompt?: string }
const snapshots = new Map<string, DraftSnapshot>()
const pendingAi = new Map<Channel, DraftSnapshot>()
export const draftStore = {
  save(id: string, snap: DraftSnapshot) { snapshots.set(id, snap) },
  get(id: string): DraftSnapshot | undefined { return snapshots.get(id) },
  /** Hand an AI-built draft to the wizard for a channel. The wizard reads it when opened with ?ai=1. */
  setPending(channel: Channel, snap: DraftSnapshot) { pendingAi.set(channel, snap) },
  takePending(channel: Channel): DraftSnapshot | undefined { return pendingAi.get(channel) },
}

export function newCampaignId(): string {
  return `cm-new-${++idCounter}`
}

/* ------------------------------------------------------------------ report helpers */

/** Deterministic pseudo-random in [0,1) so report charts are stable between server and client. */
export function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

export const pct = (n: number, d: number) => (d > 0 ? (n / d) * 100 : 0)
export const fmtPct = (n: number) => `${n.toFixed(1)}%`
