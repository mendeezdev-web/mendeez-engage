"use client"

import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { api, useApiQuery, withQuery } from '@/lib/api-client'
import type { ApiResult, QueryState } from '@/lib/api-client'
import { setLibraryTemplates } from './registry'
import { EVENT_OPTIONS } from './types'
import type { FlowGraph, JourneyOptions, JourneyRecord, JourneyReport, JourneySettings, JourneyStatus, JourneySummary, EntryType } from './types'

/* Journeys live in the database. Every call goes through /api/admin/journeys (see src/server/admin/journeys.ts). */

const BASE = '/api/admin/journeys'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const useJourneyList = (): QueryState<{ journeys: JourneySummary[] }> => useApiQuery(BASE)
export const useJourneyRecord = (id: string | undefined): QueryState<JourneyRecord> => useApiQuery(id ? `${BASE}/${id}` : null)
export const useJourneyReport = (id: string | undefined, range?: { from?: string; to?: string }): QueryState<JourneyReport> =>
  useApiQuery(id ? withQuery(`${BASE}/${id}/report`, { from: range?.from, to: range?.to }) : null)

/* Pickers (segments, templates, events): one shared fetch for every component that needs them. */
interface OptionsState { data: JourneyOptions | undefined; error: string | null; loading: boolean }
let optionsState: OptionsState = { data: undefined, error: null, loading: false }
const optionsSubs = new Set<() => void>()
const setOptions = (s: OptionsState) => { optionsState = s; optionsSubs.forEach((l) => l()) }
function loadOptions() {
  if (optionsState.loading) return
  setOptions({ ...optionsState, loading: true })
  void api.get<JourneyOptions>(`${BASE}/options`).then((r) => {
    if (r.ok) { setLibraryTemplates(r.data.templates); setOptions({ data: r.data, error: null, loading: false }) }
    else setOptions({ data: optionsState.data, error: r.error, loading: false })
  })
}

/** Segments, templates and event names for the pickers. Also tells graph.ts which WhatsApp templates are approved. */
export function useJourneyOptions(): OptionsState & { reload: () => void } {
  const state = useSyncExternalStore((l) => { optionsSubs.add(l); return () => { optionsSubs.delete(l) } }, () => optionsState, () => optionsState)
  useEffect(() => { if (!optionsState.data && !optionsState.loading && !optionsState.error) loadOptions() }, [])
  return { ...state, reload: loadOptions }
}

/** The standard event names plus any the database knows about (custom events). */
export function useEventOptions(): string[] {
  const { data } = useJourneyOptions()
  return useMemo(() => [...new Set([...EVENT_OPTIONS, ...(data?.events ?? [])])], [data])
}

/** Template graphs and assistant drafts carry placeholder template ids; only real library ids may reach the server. */
export function sanitizeGraph(g: FlowGraph): FlowGraph {
  return {
    ...g,
    nodes: g.nodes.map((n) => (n.type === 'send' && n.config.templateId && !UUID.test(String(n.config.templateId)) ? { ...n, config: { ...n.config, templateId: '' } } : n)),
  }
}

export interface CreateInput {
  name: string
  entryType?: EntryType
  settings?: JourneySettings
  graph?: FlowGraph
  templateKey?: string
  aiPrompt?: string
  wizardStep?: number
}

export const journeyApi = {
  create: (input: CreateInput): Promise<ApiResult<JourneyRecord>> => api.post<JourneyRecord>(BASE, { ...input, ...(input.graph ? { graph: sanitizeGraph(input.graph) } : {}) }),
  update: (id: string, patch: { name?: string; settings?: JourneySettings; wizardStep?: number }) => api.patch<JourneyRecord>(`${BASE}/${id}`, patch),
  saveGraph: (id: string, graph: FlowGraph) => api.put<{ unpublishedChanges: boolean; draftVersion: number; warnings: { nodeId?: string; message: string }[] }>(`${BASE}/${id}/graph`, { graph }),
  validate: (id: string) => api.post<{ issues: { nodeId?: string; severity: 'error' | 'warning'; message: string }[]; errors: number; warnings: number }>(`${BASE}/${id}/validate`),
  publish: (id: string) => api.post<JourneyRecord>(`${BASE}/${id}/publish`),
  pause: (id: string) => api.post<{ status: JourneyStatus }>(`${BASE}/${id}/pause`),
  resume: (id: string) => api.post<{ status: JourneyStatus }>(`${BASE}/${id}/resume`),
  archive: (id: string) => api.post<{ status: JourneyStatus; exited: number }>(`${BASE}/${id}/archive`),
  duplicate: (id: string) => api.post<JourneyRecord>(`${BASE}/${id}/duplicate`),
  discardDraft: (id: string) => api.post<{ ok: true }>(`${BASE}/${id}/discard-draft`),
  remove: (id: string) => api.del<{ ok: true }>(`${BASE}/${id}`),
}
