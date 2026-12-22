"use client"

// Client side of /api/admin/campaigns: response types, the options (segments + templates) every wizard step reads, and small helpers.
import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { ErrorState } from '@/components/app/error-state'
import { SectionCard } from '@/components/app/section-card'
import { Skeleton } from '@/components/ui/skeleton'
import type { Segment, Template } from '@/data/types'
import { api, useApiQuery } from '@/lib/api-client'
import type { CampaignDetail, CampaignReport, CampaignSummary, SegmentOption, TemplateOption } from '@/server/admin/campaigns-store'
import type { StatusGroup } from '@/server/admin/campaigns'

export type { CampaignDetail, CampaignReport, CampaignSummary }
export type CampaignTemplate = Template & { variables: TemplateOption['variables'] }
export interface CampaignList { campaigns: CampaignSummary[]; total: number; counts: Record<'all' | StatusGroup, number>; limit: number; offset: number }

interface OptionsResponse { segments: SegmentOption[]; templates: TemplateOption[]; approvalThreshold: number }

export interface CampaignOptions {
  segments: Segment[]
  templates: CampaignTemplate[]
  approvalThreshold: number
  getTemplate: (id: string) => CampaignTemplate | undefined
  templatesFor: (channel: Template['channel']) => CampaignTemplate[]
}

const OptionsContext = createContext<CampaignOptions | null>(null)

export function useCampaignOptions(): CampaignOptions {
  const v = useContext(OptionsContext)
  if (!v) throw new Error('useCampaignOptions must be used inside <CampaignOptionsProvider>')
  return v
}

/** Loads the segments and templates the wizard can pick from; shows a skeleton while loading and an error with retry if it fails. */
export function CampaignOptionsProvider({ children }: { children: ReactNode }) {
  const q = useApiQuery<OptionsResponse>('/api/admin/campaigns/options')
  const value = useMemo<CampaignOptions | null>(() => {
    if (!q.data) return null
    const templates = q.data.templates as CampaignTemplate[]
    return {
      segments: q.data.segments, templates, approvalThreshold: q.data.approvalThreshold,
      getTemplate: (id) => templates.find((t) => t.id === id),
      templatesFor: (channel) => templates.filter((t) => t.channel === channel),
    }
  }, [q.data])

  if (q.error && !value) {
    return <SectionCard><ErrorState title="Could not load segments and templates" description={q.error} onRetry={q.reload} /></SectionCard>
  }
  if (!value) return <FormSkeleton />
  return <OptionsContext.Provider value={value}>{children}</OptionsContext.Provider>
}

export function FormSkeleton() {
  return <div aria-busy="true" aria-label="Loading campaign form" className="space-y-4"><Skeleton className="h-8 w-64" /><Skeleton className="h-24 w-full" /><Skeleton className="h-80 w-full" /></div>
}

/** Release problems from the server ("The content step is not saved.") -> the wizard step the person should open. */
export function problemStep(message: string): number {
  const m = message.toLowerCase()
  if (/segment|reachable/.test(m)) return 0
  if (/goal/.test(m)) return 1
  if (/content|template|subject|sms message|push|design|whatsapp|pop-up/.test(m)) return 2
  if (/send|schedule|periodic|event|time|date/.test(m)) return 3
  return 4
}

/** "26-Dec-2026, 6:55 PM" style line for the schedule of a campaign in the list and report. */
export function scheduleText(c: Pick<CampaignSummary, 'scheduleLabel' | 'type'>): string {
  if (c.scheduleLabel) return c.scheduleLabel
  return c.type === 'event' ? 'On trigger' : 'Not scheduled'
}

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi' })
/** Date only, in Pakistan time (the app's working time zone). */
export const fmtCreated = (iso: string): string => dateFmt.format(new Date(iso)).replace(/ /g, '-')

export type PublishResult =
  | { ok: true; data: { status: string; needsApproval: boolean; audience: number } }
  | { ok: false; error: string; problems: string[] }

/** Publish with the list of problems the server found (api-client keeps only the first message). Never throws. */
export async function publishRequest(id: string): Promise<PublishResult> {
  try {
    const res = await fetch(`/api/admin/campaigns/${id}/publish`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    const body = (await res.json().catch(() => null)) as { error?: string; details?: unknown } | null
    if (res.ok) return { ok: true, data: body as Extract<PublishResult, { ok: true }>['data'] }
    const problems = res.status === 422 && Array.isArray(body?.details) ? body.details.filter((x): x is string => typeof x === 'string') : []
    return { ok: false, error: body?.error ?? (res.status === 403 ? 'Your role cannot do this.' : 'Something went wrong. Try again.'), problems }
  } catch {
    return { ok: false, error: 'Could not reach the server. Check your connection and try again.', problems: [] }
  }
}

export type CampaignAction = 'approve' | 'reject' | 'pause' | 'resume' | 'cancel' | 'duplicate'
/** POST /api/admin/campaigns/:id/<action>. Resolves with the result; never throws (see api-client). */
export const campaignAction = <T = unknown,>(id: string, action: CampaignAction, body?: unknown) => api.post<T>(`/api/admin/campaigns/${id}/${action}`, body)
