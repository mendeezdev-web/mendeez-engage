"use client"

import { useSyncExternalStore } from 'react'
import { cloneGraph } from './graph'
import type { FlowGraph, JourneyRecord } from './types'

/* In-memory journey store (starts empty). Survives client-side navigation. */

let state: JourneyRecord[] = []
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

