"use client"

import { useSyncExternalStore } from 'react'
import { journeys as mockJourneys } from '@/data/mock'
import type { Journey } from '@/data/types'
import { cloneGraph } from './graph'
import { getFlowTemplate, templateSettings } from './templates'
import { defaultSettings } from './types'
import type { FlowGraph, JourneyRecord, JourneySettings } from './types'

/* In-memory journey store (mock data). Survives client-side navigation. */

function seed(base: Journey, templateId: string, patch: Partial<JourneySettings> = {}): JourneyRecord {
  const t = getFlowTemplate(templateId)!
  return {
    ...base,
    settings: { ...templateSettings(t), startDate: base.start, endDate: base.end ?? '', ...patch },
    flow: t.build(),
    wizardStep: 6,
    templateId,
  }
}

function buildSeed(): JourneyRecord[] {
  const j = (id: string) => mockJourneys.find((x) => x.id === id)!
  const cart = seed(j('j2'), 'abandoned-cart')
  const draft: FlowGraph = cloneGraph(cart.flow)
  const w1 = draft.nodes.find((n) => n.id === 'w1')!
  w1.config = { ...w1.config, amount: 2, label: 'Wait 2 hours for order' }
  cart.draftFlow = draft

  const birthday = seed(j('j5'), 'birthday')
  birthday.wizardStep = 4

  const extras: Journey[] = [
    { id: 'j6', name: 'Order confirmed', type: 'event', status: 'active', trigger: 'Order approved in the OMS', start: '2026-09-01', createdBy: 'Sameer', entered: 16890, converted: 0, revenue: 0, ctr: 3.1, cvr: 0 },
    { id: 'j7', name: 'Shipped', type: 'event', status: 'active', trigger: 'Order dispatched in the OMS', start: '2026-09-01', createdBy: 'Sameer', entered: 16120, converted: 0, revenue: 0, ctr: 12.4, cvr: 0 },
    { id: 'j8', name: 'Abandoned checkout', type: 'event', status: 'draft', trigger: 'Started checkout, no order in 30 minutes', start: '2026-12-28', createdBy: 'Hira', entered: 0, converted: 0, revenue: 0, ctr: 0, cvr: 0 },
    { id: 'j9', name: 'Winter sale reminder', type: 'one-time', status: 'active', trigger: 'Segment: Repeat buyers', nextRun: '2026-12-26 12:00', start: '2026-12-26', end: '2026-12-30', createdBy: 'Hira', entered: 0, converted: 0, revenue: 0, ctr: 0, cvr: 0 },
  ]
  const winter: JourneyRecord = {
    ...extras[3],
    settings: { ...defaultSettings('one-time'), oneTimeDate: '2026-12-26', oneTimeTime: '12:00', segmentMode: 'saved', segmentId: 's2', startDate: '2026-12-26', endDate: '2026-12-30', goalEvent: 'Complete Order', goalWindowAmount: 3, exitEvents: [] },
    flow: {
      nodes: [
        { id: 't', type: 'trigger', config: { label: 'Segment enters once', kind: 'segment', segmentName: 'Repeat buyers' } },
        { id: 's1', type: 'send', config: { label: 'WhatsApp: sale reminder', channel: 'whatsapp', templateName: 'winter_sale (approved)', body: 'The Winter Sale starts today, {{name}}! Up to 40% off.' } },
        { id: 'w1', type: 'wait', config: { label: 'Wait 1 day', mode: 'duration', amount: 1, unit: 'days' } },
        { id: 's2', type: 'send', config: { label: 'SMS: last day nudge', channel: 'sms', body: 'MENDEEZ: Winter Sale ends soon. Shop: {{shop_link}} Reply STOP to unsubscribe' } },
        { id: 'x', type: 'exit', config: { label: 'Exit', reason: '' } },
      ],
      edges: [
        { id: 't-out', source: 't', target: 's1', handle: 'out' }, { id: 's1-out', source: 's1', target: 'w1', handle: 'out' },
        { id: 'w1-out', source: 'w1', target: 's2', handle: 'out' }, { id: 's2-out', source: 's2', target: 'x', handle: 'out' },
      ],
    },
    wizardStep: 6,
  }
  return [
    seed(j('j1'), 'cod'),
    cart,
    seed(j('j3'), 'winback-series'),
    seed(j('j4'), 'welcome'),
    birthday,
    seed(extras[0], 'order-confirmed'),
    seed(extras[1], 'shipped'),
    { ...seed(extras[2], 'abandoned-checkout'), wizardStep: 5 },
    winter,
  ]
}

let state: JourneyRecord[] = buildSeed()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const set = (next: JourneyRecord[]) => { state = next; emit() }

export const getJourneyRecords = () => state
export const getJourneyRecord = (id: string) => state.find((j) => j.id === id)
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

export function useJourneyRecords(): JourneyRecord[] {
  return useSyncExternalStore(subscribe, () => state, () => state)
}
export function useJourneyRecord(id: string | undefined): JourneyRecord | undefined {
  const all = useJourneyRecords()
  return id ? all.find((j) => j.id === id) : undefined
}

export function createJourney(input: Partial<JourneyRecord> & Pick<JourneyRecord, 'name' | 'type' | 'settings' | 'flow'>): JourneyRecord {
  const n = Math.max(0, ...state.map((j) => Number(j.id.replace(/\D/g, '')) || 0)) + 1
  const rec: JourneyRecord = {
    id: `j${n}`, status: 'draft', trigger: '', start: input.settings.startDate, createdBy: 'Sameer',
    entered: 0, converted: 0, revenue: 0, ctr: 0, cvr: 0, wizardStep: 0, ...input,
  }
  set([rec, ...state])
  return rec
}

export function patchJourney(id: string, patch: Partial<JourneyRecord>) {
  set(state.map((j) => (j.id === id ? { ...j, ...patch } : j)))
}

export function deleteJourney(id: string) { set(state.filter((j) => j.id !== id)) }

export function duplicateJourney(id: string): JourneyRecord | undefined {
  const src = getJourneyRecord(id)
  if (!src) return undefined
  return createJourney({
    name: `Copy of ${src.name}`, type: src.type, trigger: src.trigger, settings: { ...src.settings },
    flow: cloneGraph(src.draftFlow ?? src.flow), wizardStep: 6, templateId: src.templateId,
  })
}

/** Edits to a live journey are saved as a draft; edits to a draft journey go straight to its flow. */
export function saveJourneyFlow(id: string, graph: FlowGraph) {
  const rec = getJourneyRecord(id)
  if (!rec) return
  if (rec.status === 'draft') patchJourney(id, { flow: graph, wizardStep: Math.max(rec.wizardStep, 6) })
  else {
    const changed = JSON.stringify(graph) !== JSON.stringify(rec.flow)
    patchJourney(id, { draftFlow: changed ? graph : undefined, unpublishedChanges: changed })
  }
}

export function publishJourney(id: string, graph: FlowGraph) {
  const rec = getJourneyRecord(id)
  if (!rec) return
  patchJourney(id, {
    flow: graph, draftFlow: undefined, unpublishedChanges: false,
    status: rec.status === 'paused' ? 'paused' : 'active', wizardStep: 6,
  })
}

export function toggleJourneyPause(id: string): JourneyRecord['status'] | undefined {
  const rec = getJourneyRecord(id)
  if (!rec) return undefined
  const next = rec.status === 'paused' ? 'active' : 'paused'
  patchJourney(id, { status: next })
  return next
}

export function discardDraftChanges(id: string) { patchJourney(id, { draftFlow: undefined, unpublishedChanges: false }) }

