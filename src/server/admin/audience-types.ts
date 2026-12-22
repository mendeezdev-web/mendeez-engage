// JSON shapes of the audience admin API (/api/admin/profiles/**, /api/admin/segments/**). Shared by the routes and the screens.
import type { UiRule } from './audience-rules'

export type { UiRule }
export type MsgChannel = 'whatsapp' | 'sms' | 'email' | 'push'
export type ConsentChannel = MsgChannel | 'popup'
export type ConsentState = 'opted_in' | 'opted_out' | 'unknown'
export type Lifecycle = 'new' | 'active' | 'at-risk' | 'lapsed'

export interface ProfileRow {
  id: string
  name: string | null
  phone: string | null // +92 3xx xxxxxxx
  email: string | null
  city: string | null
  gender: 'male' | 'female' | 'other' | null
  language: 'English' | 'Urdu'
  lifecycle: Lifecycle
  totalOrders: number
  totalSpent: number
  lastOrderAt: string | null
  consent: Record<MsgChannel, boolean>
}
export interface ProfileList { rows: ProfileRow[]; total: number; limit: number; offset: number; capped: boolean }
export interface ProfileStats { total: number; ordered: number; optedIn: Record<MsgChannel, number> }

export interface TimelineEntry { id: string; at: string; kind: 'order' | 'event' | 'message'; title: string; detail?: string; channel?: MsgChannel | 'popup' }
export interface ReceivedMessage { ref: string; name: string; kind: 'campaign' | 'journey'; channel: ConsentChannel; sentAt: string | null; status: string }
export interface MergeEntry { id: string; secondaryId: string; secondaryName: string | null; secondaryPhone: string | null; secondaryEmail: string | null; mergedAt: string; reason: string | null; mergedBy: string | null }

export interface ProfileDetail {
  profile: {
    id: string; name: string | null; phone: string | null; email: string | null; city: string | null
    gender: 'male' | 'female' | 'other' | null; language: 'English' | 'Urdu'; birthday: string | null; signupAt: string
    totalOrders: number; totalSpent: number; aov: number; firstOrderAt: string | null; lastOrderAt: string | null
    onlineOrders: number; instoreOrders: number
    codOrders: number; codDelivered: number; codRefused: number; codReturned: number; codReturnRate: number
    interest: { categories: string[]; sizes: string[]; colors: string[] }
    engagement: Partial<Record<MsgChannel, { openedAt: string | null; clickedAt: string | null; repliedAt: string | null }>>
    lastSiteVisitAt: string | null
    rfm: { r: number; f: number; m: number } | null
    lifecycle: Lifecycle
    custom: Record<string, string>
    mergedInto: string | null
  }
  consent: Array<{ channel: ConsentChannel; status: ConsentState; source: string | null; changedAt: string | null }>
  timeline: TimelineEntry[]
  received: ReceivedMessage[]
  segments: Array<{ id: string; name: string; description: string; prebuilt: boolean }>
  merges: MergeEntry[]
  /** Open duplicate suggestions found by identity matching (phone matched one profile, email another). */
  duplicates: ProfileRow[]
  mergedIntoName: string | null
}

export interface Reach { whatsapp: number; sms: number; email: number; push: number }
export interface SegmentDto {
  id: string
  name: string
  description: string
  prebuilt: boolean
  /** null = ready-made rules the builder cannot show as a list (view only) */
  rules: UiRule[] | null
  size: number
  reach: Reach
  trend: number[]
  updatedAt: string
  lastRefreshedAt: string | null
}
export interface SegmentPreview { size: number; scanned: number; profiles: number; reach: Reach; complete: boolean }

export type UploadStatus = 'new' | 'updated' | 'skipped' | 'duplicate' | 'error'
export interface ImportSummary { new: number; updated: number; skipped: number; duplicates: number; errors: number }
export interface UploadPreview { summary: ImportSummary; lines: Array<{ line: number; status: UploadStatus; error?: string }> }
export interface UploadRecord { id: string; file: string; by: string; at: string; rows: number; created: number; updated: number; skipped: number; errors: number; source: string; status: 'importing' | 'completed' | 'completed with errors' | 'failed' }
