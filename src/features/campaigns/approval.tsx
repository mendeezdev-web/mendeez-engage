"use client"

import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { campaignAction } from './api'
import { Field } from './kit'

type Ref = { id: string; name: string; type: string }

/** Approve a campaign that is waiting for approval. `onDone` runs after a successful approval (reload the data). */
export async function approveCampaign(c: Ref, onDone?: () => void) {
  const r = await campaignAction(c.id, 'approve')
  if (!r.ok) { toast.error(r.error); return }
  toast.success(`"${c.name}" approved. ${c.type === 'event' ? 'It is now live.' : 'It is scheduled.'}`)
  onDone?.()
}

/** Reject dialog for a campaign waiting for approval. The reason is saved on the campaign and the campaign returns to Draft. */
export function RejectCampaignDialog({ campaign, onClose, onDone }: { campaign: Pick<Ref, 'id' | 'name'> | null; onClose: () => void; onDone?: () => void }) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const close = () => { setReason(''); setError(''); onClose() }
  async function reject() {
    if (!reason.trim()) { setError('Reason should not be empty.'); return }
    if (!campaign) return
    setBusy(true)
    const r = await campaignAction(campaign.id, 'reject', { reason: reason.trim() })
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    toast.success(`"${campaign.name}" rejected and moved to draft`)
    close()
    onDone?.()
  }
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
          <Button variant="destructive" onClick={reject} disabled={busy}>Reject campaign</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
