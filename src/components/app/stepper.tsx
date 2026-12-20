"use client"

import { Fragment } from 'react'
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface StepperStep { label: string; done?: boolean; disabled?: boolean }

/**
 * Wizard stepper shared by campaigns and journeys. `current` is 0-based; steps marked `done` show a tick,
 * the current step is outlined in the primary colour, `onSelect` receives the clicked index.
 * Steps are real buttons (keyboard reachable, aria-current="step" on the current one).
 */
export function Stepper({ steps, current, onSelect, label = 'Steps' }: { steps: StepperStep[]; current: number; onSelect: (index: number) => void; label?: string }) {
  return (
    <nav aria-label={label} className="mb-6">
      <ol className="flex flex-wrap items-center gap-y-1">
        {steps.map((s, i) => {
          const isCurrent = i === current
          const ticked = !!s.done && !isCurrent
          return (
            <Fragment key={s.label}>
              <li>
                <button
                  type="button"
                  disabled={s.disabled}
                  aria-current={isCurrent ? 'step' : undefined}
                  onClick={() => onSelect(i)}
                  className={cn(
                    'flex h-9 items-center gap-2 rounded-md px-2 text-sm transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50',
                    isCurrent ? 'font-medium text-foreground' : 'text-muted-foreground',
                  )}
                >
                  <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums', isCurrent ? 'border-primary bg-primary text-primary-foreground' : ticked ? 'border-primary text-primary' : 'border-border')}>
                    {ticked ? <Check className="size-3" aria-label="Done" /> : i + 1}
                  </span>
                  {s.label}
                </button>
              </li>
              {i < steps.length - 1 && <li aria-hidden className={cn('mx-1 h-px w-6 shrink-0', s.done ? 'bg-primary' : 'bg-border')} />}
            </Fragment>
          )
        })}
      </ol>
    </nav>
  )
}
