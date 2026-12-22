"use client"

// Rules behind the "Ready-made audiences" shortcuts. Sizes and reach are counted by the server (previewAudience), never estimated here.
import { useCallback, useEffect, useState } from 'react'
import { attr, ruleText } from '@/features/audience/rules'
import type { Rule } from '@/features/audience/rules'
import { previewAudience } from '@/features/audience/store'
import type { Reach } from '@/features/audience/store'

export interface Shortcut {
  id: string
  title: string
  description: string
  rules: () => Rule[]
}

export const SHORTCUTS: Shortcut[] = [
  { id: 'r1', title: 'Ordered 3+ times', description: 'Loyal repeat buyers', rules: () => [attr('total_orders', '>=', '3')] },
  { id: 'r2', title: 'Stopped ordering', description: 'No order in 60+ days', rules: () => [attr('total_orders', '>=', '1'), attr('days_since_order', '>', '60')] },
  { id: 'r3', title: 'Spend the most', description: 'Top 10% by total spent', rules: () => [attr('spend_rank', '<=', '10')] },
  { id: 'r4', title: 'High COD risk', description: 'Refused or returned 2 or more COD orders', rules: () => [attr('cod_bad', '>=', '2')] },
]

export type ShortcutState =
  | { status: 'loading' }
  | { status: 'error'; error: string }
  | { status: 'ready'; size: number; reach: Reach; complete: boolean }

export interface LiveShortcut extends Shortcut { liveRules: Rule[]; ruleLines: string[]; state: ShortcutState }

/** Counts every shortcut on the server. `reload` counts again. */
export function useLiveShortcuts(): { items: LiveShortcut[]; reload: () => void } {
  const [states, setStates] = useState<Record<string, ShortcutState>>({})
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let live = true
    void Promise.all(SHORTCUTS.map(async (s) => {
      const r = await previewAudience(s.rules())
      if (!live) return
      setStates((cur) => ({ ...cur, [s.id]: r.ok ? { status: 'ready', size: r.data.size, reach: r.data.reach, complete: r.data.complete } : { status: 'error', error: r.error } }))
    }))
    return () => { live = false }
  }, [tick])

  const reload = useCallback(() => { setStates({}); setTick((t) => t + 1) }, [])
  const items = SHORTCUTS.map((s) => {
    const liveRules = s.rules()
    return { ...s, liveRules, ruleLines: liveRules.map((r, i) => (i > 0 ? `${r.join.toUpperCase()} ${ruleText(r)}` : ruleText(r))), state: states[s.id] ?? { status: 'loading' as const } }
  })
  return { items, reload }
}
