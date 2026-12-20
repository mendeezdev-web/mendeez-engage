// Real rules behind the "Reach customers who..." shortcuts. Sizes and reach are computed from the customer base.
import { attr, computeAudience, ev, ruleText } from '@/features/audience/rules'
import type { Rule } from '@/features/audience/rules'
import { shortcuts, type Shortcut } from './data'

const within = (n: number) => ({ kind: 'within' as const, n })

const RULES: Record<string, () => Rule[]> = {
  r1: () => [attr('total_orders', '>=', '3')],
  r2: () => [ev('didnt', 'Complete Order', within(60)), attr('total_orders', '>=', '1')],
  r3: () => [attr('spend_rank', '<=', '10')],
  r4: () => [ev('didnt', 'Complete Order', { kind: 'any' }, [{ prop: 'discount', op: '=', value: '0' }]), attr('total_orders', '>=', '2')],
  r5: () => [ev('did', 'Complete Order', { kind: 'any' }, [{ prop: 'category', op: 'is', value: 'Shirts' }]), ev('didnt', 'Complete Order', { kind: 'any' }, [{ prop: 'category', op: 'is', value: 'Trousers' }])],
}

export interface LiveShortcut extends Shortcut {
  liveRules: Rule[]
  size: number
  rules: string[]
  reach: { whatsapp: number; sms: number; email: number; push: number }
}

export function liveShortcuts(): LiveShortcut[] {
  return shortcuts.map((s) => {
    const liveRules = RULES[s.id]()
    const a = computeAudience(liveRules)
    return {
      ...s,
      liveRules,
      size: a.total,
      rules: liveRules.map((r, i) => (i > 0 ? `${r.join.toUpperCase()} ${ruleText(r)}` : ruleText(r))),
      reach: { whatsapp: a.reach.whatsapp, sms: a.reach.sms, email: a.reach.email, push: a.reach.push },
    }
  })
}
