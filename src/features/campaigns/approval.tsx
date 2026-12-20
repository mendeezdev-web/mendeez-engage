"use client"

import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import type { Campaign } from '@/data/types'
import { campaignActions } from './data'
import { Field } from './kit'

export function approveCampaign(c: Campaign) {
  campaignActions.approve(c.id)
  toast.success(`"${c.name}" approved. ${c.type === 'event' ? 'It is now live.' : 'It is scheduled.'}`)
}

/** Reject dialog for a campaign waiting for approval. The reason is saved on the campaign and the campaign returns to Draft. */
export function RejectCampaignDialog({ campaign, onClose }: { campaign: Campaign | null; onClose: () => void }) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const close = () => { setReason(''); setError(''); onClose() }
  return (
    <Dialog open={!!campaign} onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reject this campaign?</DialogTitle>
          <DialogDescription>"{campaign?.name}" goes back to draft. The creator sees your reason.</DialogDescription>
        </DialogHeader>
        <Field label="Reason" htmlFor="reject-reason" error={error}>
          <Textarea id="reject-reason" rows={3} placeholder="For example: the offer text needs legal review." value={reason} onChange={(e) => { setReason(e.target.value); setError('') }} aria-invalid={!!error || undefined} />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={close}>Cancel</Button>
          <Button
            variant="destructive"
            onClick={() => {
              if (!reason.trim()) { setError('Reason should not be empty.'); return }
              if (campaign) { campaignActions.reject(campaign.id, reason.trim()); toast.success(`"${campaign.name}" rejected and moved to draft`) }
              close()
            }}
          >
            Reject campaign
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
