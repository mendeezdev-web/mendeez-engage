"use client"

import { Plus, Trash2, X } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { channelMeta } from '@/components/app/channel'
import { EVENT_NAMES, EVENT_PROP_OPTIONS, PROP_OPERATORS, REVENUE_FIELDS, type Goal } from '../data'
import { Field, Panel } from '../kit'
import type { StepProps } from './types'
import { SimpleSelect } from '@/components/app/simple-select'

export default function GoalsStep({ draft, errors, patch }: StepProps) {
  const { goals, viewDays, clickDays } = draft.goals
  const channel = draft.channel
  const viewWord = channel === 'popup' ? 'sees the pop-up' : channel === 'sms' ? 'receives the message' : channel === 'whatsapp' ? 'reads the message' : 'views the message'
  const slug = (draft.name || 'campaign').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

  function setGoals(next: Goal[]) { patch('goals', { goals: next }) }
  function updateGoal(i: number, p: Partial<Goal>) { setGoals(goals.map((g, idx) => (idx === i ? { ...g, ...p } : g))) }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <div className="space-y-6">
        {goals.map((g, i) => {
          const propOptions = EVENT_PROP_OPTIONS[g.event] ?? []
          const revenueOptions = REVENUE_FIELDS[g.event] ?? []
          return (
            <Panel
              key={g.id}
              title={i === 0 ? 'Conversion goal' : `Goal ${i + 1}`}
              description={i === 0 ? 'What should customers do after getting this message?' : 'An extra event to track for this campaign.'}
              actions={goals.length > 1 ? <Button variant="ghost" onClick={() => setGoals(goals.filter((x) => x.id !== g.id))}><Trash2 /> Remove</Button> : undefined}
            >
              <Field label="Event" htmlFor={`goal-${i}-event`} error={errors[`goal-${i}-event`]}>
                <SimpleSelect
                  id={`goal-${i}-event`}
                  value={g.event}
                  onChange={(v) => updateGoal(i, { event: v, props: [], revenueField: (REVENUE_FIELDS[v] ?? [])[0] ?? '' })}
                  options={EVENT_NAMES}
                  invalid={!!errors[`goal-${i}-event`]}
                  className="max-w-xs"
                />
              </Field>

              {g.props.map((p, j) => (
                <div key={p.id} className="flex flex-wrap items-start gap-2 border-t pt-3">
                  <Field error={errors[`goal-${i}-prop-${j}-name`]} className="w-44">
                    <SimpleSelect aria-label="Property" value={p.name} onChange={(v) => updateGoal(i, { props: g.props.map((x) => (x.id === p.id ? { ...x, name: v } : x)) })} options={propOptions} placeholder="Property" invalid={!!errors[`goal-${i}-prop-${j}-name`]} />
                  </Field>
                  <SimpleSelect aria-label="Operator" className="w-40" value={p.op} onChange={(v) => updateGoal(i, { props: g.props.map((x) => (x.id === p.id ? { ...x, op: v } : x)) })} options={PROP_OPERATORS} />
                  <Field error={errors[`goal-${i}-prop-${j}-value`]} className="w-40">
                    <Input value={p.value} placeholder="e.g. 5000" onChange={(e) => updateGoal(i, { props: g.props.map((x) => (x.id === p.id ? { ...x, value: e.target.value } : x)) })} aria-label="Property value" aria-invalid={!!errors[`goal-${i}-prop-${j}-value`] || undefined} />
                  </Field>
                  <Button variant="ghost" size="icon" aria-label="Remove property" onClick={() => updateGoal(i, { props: g.props.filter((x) => x.id !== p.id) })}><X /></Button>
                </div>
              ))}
              {propOptions.length > 0 && (
                <Button variant="outline" onClick={() => updateGoal(i, { props: [...g.props, { id: `p${g.props.length + 1}-${Date.now()}`, name: '', op: 'is greater than', value: '' }] })}>
                  <Plus /> Add property
                </Button>
              )}

              {revenueOptions.length > 0 && (
                <>
                  <Separator />
                  <Field label="Track revenue" hint="The field that counts as revenue for this event, for example the order total.">
                    <SimpleSelect value={g.revenueField || '__none'} onChange={(v) => updateGoal(i, { revenueField: v === '__none' ? '' : v })} options={[{ value: '__none', label: 'None (do not track revenue)' }, ...revenueOptions.map((o) => ({ value: o, label: o }))]} className="max-w-xs" />
                  </Field>
                </>
              )}
            </Panel>
          )
        })}
        <Button variant="outline" onClick={() => setGoals([...goals, { id: `g-${Date.now()}`, event: 'Added to Cart', props: [], revenueField: '' }])}>
          <Plus /> Add another goal
        </Button>
      </div>

      <div className="space-y-6">
        <Panel title="Attribution window" description="How long after a message we count a goal for this campaign.">
          <Field label={`Count the goal for N days after the customer ${viewWord}`} error={errors.viewDays} htmlFor="view-days">
            <div className="flex items-center gap-2">
              <Input id="view-days" type="number" min={0} max={30} className="w-20" value={viewDays} onChange={(e) => patch('goals', { viewDays: e.target.value === '' ? NaN : Number(e.target.value) })} aria-invalid={!!errors.viewDays || undefined} />
              <span className="text-sm text-muted-foreground">day(s) after view</span>
            </div>
          </Field>
          <Field label="Count the goal for N days after the customer clicks it" error={errors.clickDays} htmlFor="click-days">
            <div className="flex items-center gap-2">
              <Input id="click-days" type="number" min={1} max={30} className="w-20" value={clickDays} onChange={(e) => patch('goals', { clickDays: e.target.value === '' ? NaN : Number(e.target.value) })} aria-invalid={!!errors.clickDays || undefined} />
              <span className="text-sm text-muted-foreground">day(s) after click</span>
            </div>
          </Field>
          <p className="text-xs text-muted-foreground">Defaults are 1 day after a view and 7 days after a click.</p>
        </Panel>

        <Alert>
          <AlertTitle>How revenue is counted</AlertTitle>
          <AlertDescription>
            {goals[0]?.revenueField
              ? `Revenue is the "${goals[0].revenueField}" of each ${goals[0].event} event that happens inside the attribution window.`
              : 'No revenue field is set, so only goal conversions are counted.'}
          </AlertDescription>
        </Alert>

        <Alert>
          <AlertTitle>UTM tags are added automatically</AlertTitle>
          <AlertDescription className="font-mono text-xs break-all">
            utm_source=mendeez&amp;utm_medium={draft.channel === 'popup' ? 'popup' : channelMeta[channel].label.toLowerCase().replace(' ', '-')}&amp;utm_campaign={slug}
          </AlertDescription>
        </Alert>
      </div>
    </div>
  )
}
