// Rule-based "AI" for the segment builder: a keyword interpreter that turns plain words into real rules.
// Counts always come from evaluating the rules against the customer base (never estimated).
import { CATEGORIES, CITIES, POOL_SIZE } from './pool'
import { attr, computeAudience, ev, rid, ruleText } from './rules'
import type { Audience, EventRule, Rule } from './rules'
import { fmtNum } from '@/lib/format'

export interface Suggestion { label: string; rule: Rule; count: number }
export interface AiReply {
  rules: Rule[] | null
  steps: string[]
  text: string
  audience: Audience
  suggestions: Suggestion[]
}

export const STARTER_PROMPTS = [
  'Everyone who has ordered and has an email',
  "Customers who haven't ordered in 90 days",
  'Women in Lahore who spent over Rs 20,000',
  'Added to cart this week but did not buy',
]

const within = (n: number) => ({ kind: 'within' as const, n })

function daysFrom(t: string): number | null {
  const m = t.match(/(?:last|past|previous|in|within|since)\s+(\d+)\s*(day|week|month|year)s?/)
  if (m) return Number(m[1]) * ({ day: 1, week: 7, month: 30, year: 365 } as const)[m[2] as 'day']
  if (/this week|last week|past week/.test(t)) return 7
  if (/this month|last month|past month/.test(t)) return 30
  if (/this year|last year|past year/.test(t)) return 365
  if (/today|yesterday/.test(t)) return 1
  const m2 = t.match(/(\d+)\s*days?/)
  return m2 ? Number(m2[1]) : null
}
function money(t: string): number | null {
  const m = t.match(/(?:spent|spend|spending|worth|over|above|more than|at least|>=?)\s*(?:rs\.?|pkr|₨)?\s*([\d,]+(?:\.\d+)?)\s*(k|m)?/)
  if (!m) return null
  let n = Number(m[1].replace(/,/g, ''))
  if (m[2] === 'k') n *= 1000
  if (m[2] === 'm') n *= 1_000_000
  return n
}

const PREBUILT: { re: RegExp; label: string; build: () => Rule[] }[] = [
  { re: /\bvip\b|top spenders?|biggest spenders?|highest spend/, label: 'VIP (top 10% by total spent)', build: () => [attr('spend_rank', '<=', '10')] },
  { re: /\bat[- ]risk\b/, label: 'At risk (last order 60–120 days ago)', build: () => [ev('did', 'Complete Order', { kind: 'range', from: 60, to: 120 }), ev('didnt', 'Complete Order', within(59))] },
  { re: /\blapsed\b/, label: 'Lapsed (no order in 120+ days)', build: () => [attr('total_orders', '>=', '1'), ev('didnt', 'Complete Order', within(120))] },
  { re: /(signed up|sign-?ups?|subscribers?).*(\bno\b|never|without|haven'?t|not)|never bought segment/, label: 'Never bought (signed up, no order)', build: () => [ev('did', 'Signed Up'), ev('didnt', 'Complete Order')] },
  { re: /\bnew customers?\b/, label: 'New customers (first order in last 30 days)', build: () => [attr('first_order', 'within', '30')] },
  { re: /repeat (buyers?|customers?)|loyal/, label: 'Repeat buyers (2+ orders)', build: () => [attr('total_orders', '>=', '2')] },
  { re: /high cod risk|cod risk|risky cod/, label: 'High COD risk (2+ refused or returned)', build: () => [attr('cod_bad', '>=', '2')] },
  { re: /in-?store only|outlet only|only (in|at) (the )?(store|outlet)/, label: 'In-store only', build: () => [attr('instore_orders', '>=', '1'), attr('online_orders', '=', '0')] },
]

export function interpret(input: string, current: Rule[]): AiReply {
  const t = input.toLowerCase().replace(/[’]/g, "'")
  const steps: string[] = [`Read the request: “${input.trim()}”`]
  const out: Rule[] = []

  const append = /^(also|and|add|only|now|narrow|exclude|but|plus|then)\b/.test(t) && current.length > 0
  if (append) steps.push(`Keeping your ${current.length} existing rule${current.length > 1 ? 's' : ''} and adding to them`)

  // 1. ready-made definitions
  for (const p of PREBUILT) {
    if (p.re.test(t)) { out.push(...p.build()); steps.push(`Matched the ready-made definition: ${p.label}`) }
  }

  // 2. orders
  const negOrder = !/cart/.test(t) && /(haven'?t|have not|hasn'?t|has not|not|never|didn'?t|did not|no|without|stopped)\s+(?:\w+\s+){0,2}?(ordered|bought|purchased|order|purchase|buying|ordering|buy)\b/.test(t)
  const posOrder = !negOrder && /\b(ordered|bought|purchased|buyers?|orders?)\b/.test(t)
  const d = daysFrom(t)
  const orderProps = [] as EventRule['props']
  for (const c of CATEGORIES) if (new RegExp(`\\b${c.toLowerCase()}s?\\b`).test(t) && !/view|brows|look/.test(t)) orderProps.push({ prop: 'category', op: 'is', value: c })
  if (/\bcod\b/.test(t) && !/refus|return|risk/.test(t)) orderProps.push({ prop: 'payment_method', op: 'is', value: 'COD' })
  if (/prepaid/.test(t)) orderProps.push({ prop: 'payment_method', op: 'is', value: 'Prepaid' })
  if (negOrder && !out.length) {
    const r = ev('didnt', 'Complete Order', d ? within(d) : { kind: 'any' }, orderProps)
    out.push(r)
    steps.push(`Matched “haven't ordered” → Did not do Event: Complete Order${d ? `, in the last ${d} days` : ''}`)
  } else if (posOrder && !out.length) {
    const r = ev('did', 'Complete Order', d && !/abandon|cart/.test(t) ? within(d) : { kind: 'any' }, orderProps)
    out.push(r)
    steps.push(`Matched “ordered” → Did Event: Complete Order${d && !/abandon|cart/.test(t) ? `, in the last ${d} days` : ''}${orderProps.length ? `, ${orderProps.map((p) => p.value).join(' / ')}` : ''}`)
  }
  const times = t.match(/(\d+)\s*(?:\+|or more|plus)?\s*(?:times|orders)|at least (\d+) orders?|(twice|thrice)|(\d+)\+ (?:times|orders)/)
  if (times && /order|bought|purchas/.test(t)) {
    const n = times[3] ? (times[3] === 'twice' ? 2 : 3) : Number(times[1] ?? times[2] ?? times[4])
    if (n > 1) { out.push(attr('total_orders', '>=', String(n))); steps.push(`Matched “${n}+ orders” → Have Attribute: Total orders ≥ ${n}`) }
  }

  // 3. attributes
  if (/(has|have|having|with|and)\s+(an?\s+)?(valid\s+)?email|email address|\bwith email\b|has an email/.test(t) && !/opened|clicked|replied/.test(t)) {
    out.push(attr('email', 'exists')); steps.push('Matched “has an email” → Have Attribute: Email, Value: Exists')
  }
  const chan = (t.match(/whatsapp|sms|email|push/) ?? [])[0]
  if (/opted[- ]in|subscribed|consent|reachable on|can be reached|allow/.test(t) && chan) {
    out.push(attr(`optin_${chan}`, 'is', 'yes')); steps.push(`Matched consent → Opted in: ${chan}`)
  }
  for (const c of CITIES) if (t.includes(c.toLowerCase())) { out.push(attr('city', 'is', c)); steps.push(`Matched city → City is ${c}`) }
  if (/\b(women|woman|ladies|female|females|girls?)\b/.test(t)) { out.push(attr('gender', 'is', 'female')); steps.push('Matched “women” → Gender is female') }
  else if (/\b(men|man|male|males|gents?)\b/.test(t)) { out.push(attr('gender', 'is', 'male')); steps.push('Matched “men” → Gender is male') }
  if (/\burdu\b/.test(t)) { out.push(attr('language', 'is', 'Urdu')); steps.push('Matched language → Language is Urdu') }
  else if (/\benglish\b/.test(t)) { out.push(attr('language', 'is', 'English')); steps.push('Matched language → Language is English') }
  const spend = money(t)
  if (spend && /spen[dt]|worth|over|above|more than|at least/.test(t) && !/cart/.test(t)) { out.push(attr('total_spent', '>=', String(spend))); steps.push(`Matched spend → Total spent ≥ Rs ${fmtNum(spend)}`) }
  if (/refus|return/.test(t) && !/return(ing)? customers?/.test(t)) {
    const n = Number((t.match(/(\d+)\+?\s*(?:or more\s*)?(?:cod |refused|returns?|orders)/) ?? [])[1] ?? 1)
    out.push(attr('cod_bad', '>=', String(n))); steps.push(`Matched COD behaviour → COD refused + returned ≥ ${n}`)
  }
  if (/\bonline (only|buyers)\b/.test(t)) { out.push(attr('instore_orders', '=', '0')); steps.push('Matched “online only” → In-store orders = 0') }
  else if (/in-?store|outlet/.test(t) && !PREBUILT.some((p) => p.re.test(t))) { out.push(attr('instore_orders', '>=', '1')); steps.push('Matched “in-store” → In-store orders ≥ 1') }

  // 4. site behaviour
  if (/abandon|added (it )?to (the )?cart|left .*cart|cart/.test(t)) {
    const n = d ?? 7
    out.push(ev('did', 'Added to Cart', within(n)))
    steps.push(`Matched “added to cart” → Did Event: Added to Cart, in the last ${n} days`)
    if (/not buy|did ?n'?t buy|without|no order|abandon|never|but not|did not|haven'?t/.test(t)) {
      out.push(ev('didnt', 'Complete Order', within(n))); steps.push(`Matched “did not buy” → Did not do Event: Complete Order, in the last ${n} days`)
    }
  }
  if (/viewed|browsed|looked at|visited/.test(t)) {
    const cat = CATEGORIES.find((c) => new RegExp(`\\b${c.toLowerCase()}s?\\b`).test(t))
    if (cat) { out.push(ev('did', 'Product Viewed', within(d ?? 30), [{ prop: 'category', op: 'is', value: cat }])); steps.push(`Matched “viewed ${cat}” → Did Event: Product Viewed, Property: category is ${cat}`) }
    else if (/visited|site|website/.test(t)) {
      const times2 = Number((t.match(/(\d+)\s*times/) ?? [])[1] ?? 3)
      const r = ev('did', 'Page Viewed', within(d ?? 30)); r.occurred = { op: '>=', n: times2 }
      out.push(r); steps.push(`Matched site visits → Did Event: Page Viewed ≥ ${times2} times, in the last ${d ?? 30} days`)
    }
  }
  if (/opened|clicked|replied/.test(t)) {
    const kind = /replied/.test(t) ? 'Message Replied' : /clicked/.test(t) ? 'Message Clicked' : 'Message Opened'
    const props = chan ? [{ prop: 'channel', op: 'is', value: chan }] : []
    const didnt = /(did ?n'?t|not|haven'?t|never)\s+(open|click|repl)/.test(t)
    out.push(ev(didnt ? 'didnt' : 'did', kind, within(d ?? 30), props))
    steps.push(`Matched engagement → ${didnt ? 'Did not do' : 'Did'} Event: ${kind}${chan ? ` (${chan})` : ''}, in the last ${d ?? 30} days`)
  }
  if (/signed up|sign-?ups?|subscribers?/.test(t) && !PREBUILT.some((p) => p.re.test(t))) { out.push(ev('did', 'Signed Up', d ? within(d) : { kind: 'any' })); steps.push('Matched “signed up” → Did Event: Signed Up') }

  if (!out.length) {
    const audience = computeAudience(current)
    return {
      rules: null, steps: [...steps, 'No rule keywords recognised'],
      text: "I couldn't turn that into rules yet. Try describing who they are and what they did, for example “customers in Karachi who ordered in the last 60 days” or “opened a WhatsApp message but never bought”.",
      audience, suggestions: [],
    }
  }

  // de-duplicate identical rules and set joins
  const seen = new Set<string>()
  const fresh: Rule[] = []
  for (const r of out) {
    const k = ruleText(r)
    if (seen.has(k)) continue
    seen.add(k)
    fresh.push({ ...r, id: rid(), join: 'and' })
  }
  const base = append ? current : []
  const exist = new Set(base.map((r) => ruleText(r)))
  const merged: Rule[] = [...base, ...fresh.filter((r) => !exist.has(ruleText(r)))]
  merged.forEach((r, i) => { if (i === 0) r.join = 'and' })

  const audience = computeAudience(merged)
  steps.push(`Evaluated ${merged.length} rule${merged.length > 1 ? 's' : ''} against ${fmtNum(POOL_SIZE)} customer profiles`)
  steps.push(`Counted ${fmtNum(audience.total)} matching customers and checked consent on each channel`)

  const desc = merged.map((r) => ruleText(r)).join(' AND ')
  const text = POOL_SIZE === 0
    ? `I built this audience: ${desc}. There are no customers yet, so the count is 0. Import a CSV or connect Shopify and it will fill in.`
    : audience.total === 0
    ? `I built this audience: ${desc}. No customers match right now. You could loosen a rule or remove a chip.`
    : `I built ${merged.length} rule${merged.length > 1 ? 's' : ''}: ${desc}. That matches ${fmtNum(audience.total)} customers (counted exactly from your customer data). Reachable: Email ${fmtNum(audience.reach.email)}, SMS ${fmtNum(audience.reach.sms)}, WhatsApp ${fmtNum(audience.reach.whatsapp)}.`
  return { rules: merged, steps, text, audience, suggestions: narrowSuggestions(merged, audience.total) }
}

const hasRule = (rules: Rule[], re: RegExp) => rules.some((r) => re.test(ruleText(r)))

export function narrowSuggestions(rules: Rule[], total: number, max = 4): Suggestion[] {
  const cands: { label: string; rule: Rule; skip: boolean }[] = [
    { label: 'Ordered in the last 90 days', rule: ev('did', 'Complete Order', within(90)), skip: hasRule(rules, /Did Event: Complete Order.*last/) },
    { label: 'Ordered 2+ times', rule: attr('total_orders', '>=', '2'), skip: hasRule(rules, /Total orders/) },
    { label: "Haven't ordered in 90 days", rule: ev('didnt', 'Complete Order', within(90)), skip: hasRule(rules, /Did not do Event: Complete Order/) },
    { label: 'Opted in on WhatsApp', rule: attr('optin_whatsapp', 'is', 'yes'), skip: hasRule(rules, /Opted in: WhatsApp/) },
    { label: 'Has an email', rule: attr('email', 'exists'), skip: hasRule(rules, /Attribute: Email/) },
    { label: 'Spent over Rs 20,000', rule: attr('total_spent', '>=', '20000'), skip: hasRule(rules, /Total spent/) },
    { label: 'In Karachi', rule: attr('city', 'is', 'Karachi'), skip: hasRule(rules, /City/) },
    { label: 'In Lahore', rule: attr('city', 'is', 'Lahore'), skip: hasRule(rules, /City/) },
    { label: 'Prefers Urdu', rule: attr('language', 'is', 'Urdu'), skip: hasRule(rules, /Language/) },
    { label: 'Never refused a COD order', rule: attr('cod_bad', '=', '0'), skip: hasRule(rules, /COD refused/) },
    { label: 'Opened a message in the last 30 days', rule: ev('did', 'Message Opened', within(30)), skip: hasRule(rules, /Message Opened/) },
  ]
  const res: Suggestion[] = []
  for (const c of cands) {
    if (c.skip) continue
    const count = computeAudience([...rules, { ...c.rule, id: rid(), join: 'and' }]).total
    if (count > 0 && count < total) res.push({ label: c.label, rule: c.rule, count })
    if (res.length >= max) break
  }
  return res
}

export function suggestName(rules: Rule[]): string {
  if (!rules.length) return ''
  const bits = rules.slice(0, 3).map((r) => {
    if (r.type === 'segment') return 'Segment members'
    if (r.type === 'attr') {
      switch (r.attr) {
        case 'email': return r.op === 'exists' ? 'With email' : 'No email'
        case 'city': return `${r.op === 'is' ? '' : 'Not '}${r.value}`
        case 'gender': return r.value === 'female' ? 'Women' : 'Men'
        case 'language': return `${r.value} speakers`
        case 'total_orders': return `${r.value}+ orders`
        case 'total_spent': return `Spent Rs ${Number(r.value) >= 1000 ? Number(r.value) / 1000 + 'k' : r.value}+`
        case 'cod_bad': return 'COD risk'
        case 'spend_rank': return 'Top spenders'
        default: return r.attr.startsWith('optin_') ? `${r.attr.replace('optin_', '')} opt-in` : 'Custom rule'
      }
    }
    const w = r.date.kind === 'within' ? ` ${r.date.n}d` : r.date.kind === 'exactly' ? ` ${r.date.n}d ago` : ''
    return r.type === 'did' ? `${r.event === 'Complete Order' ? 'Buyers' : r.event}${w}` : `No ${r.event === 'Complete Order' ? 'order' : r.event}${w}`
  })
  return [...new Set(bits)].join(' · ').slice(0, 60)
}
