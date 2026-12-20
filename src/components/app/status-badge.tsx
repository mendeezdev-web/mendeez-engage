'use client'

import { Badge } from '@/components/ui/badge'

type Tone = 'success' | 'warning' | 'destructive' | 'info' | 'secondary' | 'outline'

const tone: Record<string, Tone> = {
  // green: good / done
  active: 'success', approved: 'success', delivered: 'success', sent: 'success', live: 'success', connected: 'success', enabled: 'success', read: 'success', verified: 'success',
  // amber: waiting
  pending: 'warning', 'pending-approval': 'warning', queued: 'warning', 'in-review': 'warning', paused: 'warning',
  // blue: scheduled / in motion
  scheduled: 'info', running: 'info', sending: 'info',
  // neutral
  completed: 'secondary', draft: 'outline', archived: 'outline', disabled: 'outline',
  // red: bad
  rejected: 'destructive', failed: 'destructive', error: 'destructive', bounced: 'destructive', disconnected: 'destructive',
}

/**
 * Status pill. Prop: status (any string, e.g. "pending-approval"); shown in sentence case.
 * Colours: green delivered/approved/active, amber pending/paused, blue scheduled, red failed/rejected, grey draft/completed.
 * Text only: no dot or icon beside it.
 */
export function StatusBadge({ status }: { status: string }) {
  const label = status.replace(/[-_]/g, ' ')
  return <Badge variant={tone[status] ?? 'outline'}>{label.charAt(0).toUpperCase() + label.slice(1).toLowerCase()}</Badge>
}
