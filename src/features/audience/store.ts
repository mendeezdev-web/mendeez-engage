"use client"

// Saved segments, read from and written to the database through /api/admin/segments/**. Nothing is held in the browser.
import { api, useApiQuery } from '@/lib/api-client'
import type { ApiResult, QueryState } from '@/lib/api-client'
import type { SegmentDto, SegmentPreview } from '@/server/admin/audience-types'
import type { Rule } from './rules'

export interface Reach { email: number; sms: number; whatsapp: number; push: number }

export interface SegmentDef {
  id: string
  name: string
  description: string
  /** null = a ready-made segment whose rules the builder cannot list (view only) */
  rules: Rule[] | null
  prebuilt: boolean
  updatedAt: string
  trend: number[]
  size: number
  reach: Reach
  lastRefreshedAt: string | null
}

const fromDto = (s: SegmentDto): SegmentDef => ({
  id: s.id, name: s.name, description: s.description, rules: s.rules as Rule[] | null, prebuilt: s.prebuilt,
  updatedAt: s.updatedAt, trend: s.trend, size: s.size, reach: s.reach, lastRefreshedAt: s.lastRefreshedAt,
})

export const SEGMENTS_URL = '/api/admin/segments'

/** All saved segments with size, reach and trend (counted by the server). */
export function useSegments(): QueryState<SegmentDef[]> {
  const q = useApiQuery<{ segments: SegmentDto[] }>(SEGMENTS_URL)
  return { ...q, data: q.data?.segments.map(fromDto) }
}

/** Just the list (empty while loading or on error). Use `useSegments` when the screen needs loading and error states. */
export const useSegmentDefs = (): SegmentDef[] => useSegments().data ?? []

export interface SegmentSave { id?: string; name: string; description: string; rules: Rule[]; aiPrompt?: string }

/** Create (no id) or update a segment. The server validates the rules and counts the members before answering. */
export async function saveSegment(def: SegmentSave): Promise<ApiResult<SegmentDef>> {
  const body = { name: def.name, description: def.description, rules: def.rules, ...(def.aiPrompt ? { aiPrompt: def.aiPrompt } : {}) }
  const r = def.id ? await api.put<SegmentDto>(`${SEGMENTS_URL}/${def.id}`, body) : await api.post<SegmentDto>(SEGMENTS_URL, body)
  return r.ok ? { ok: true, data: fromDto(r.data) } : r
}

export const deleteSegment = (id: string) => api.del(`${SEGMENTS_URL}/${id}`)

/** Live count and reach for rules that are not saved yet. */
export const previewAudience = (rules: Rule[]) => api.post<SegmentPreview>(`${SEGMENTS_URL}/preview`, { rules })

export interface SegmentStats { total: number; reach: Reach; trend: number[] }
/** Size, reach and trend as last counted by the server. */
export const segmentStats = (def: SegmentDef): SegmentStats => ({ total: def.size, reach: def.reach, trend: def.trend })
