import type { Segment } from '@/data/types'
import type { CampaignDraft, Errors } from '../data'

export interface StepProps {
  draft: CampaignDraft
  errors: Errors
  patch: <K extends 'segment' | 'goals' | 'content' | 'schedule'>(key: K, value: Partial<CampaignDraft[K]>) => void
  customSegments: Segment[]
  audience: number
  goToStep: (i: number) => void
}
