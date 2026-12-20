// Email IP warm-up throttle. Start slow, raise the allowed speed step by step as volume builds.
// Campaigns above the current limit are queued and sent at the allowed speed with no action from the team.

export interface WarmupStage {
  idx: number
  min_total_sent: number
  per_minute: number
  label: string
}

export const DEFAULT_STAGES: WarmupStage[] = [
  { idx: 0, min_total_sent: 0, per_minute: 50, label: 'Warming up (new IP)' },
  { idx: 1, min_total_sent: 5_000, per_minute: 100, label: 'Warming up' },
  { idx: 2, min_total_sent: 25_000, per_minute: 200, label: 'Building reputation' },
  { idx: 3, min_total_sent: 100_000, per_minute: 300, label: 'Building reputation' },
  { idx: 4, min_total_sent: 300_000, per_minute: 500, label: 'Almost full speed' },
  { idx: 5, min_total_sent: 800_000, per_minute: 1000, label: 'Almost full speed' },
  { idx: 6, min_total_sent: 2_000_000, per_minute: 2000, label: 'Full speed' },
]

export interface WarmupStatus {
  stage: WarmupStage
  nextStage: WarmupStage | null
  /** Emails still needed before the next step (e.g. "392,486 more until 300/min"). */
  remainingToNext: number | null
  baseLimitPerMinute: number
  /** Limit after reputation slowdown (bounces / complaints). 0 when sending is paused. */
  effectiveLimitPerMinute: number
  paused: boolean
  message: string
}

export function stageFor(totalSent: number, stages: WarmupStage[] = DEFAULT_STAGES): WarmupStage {
  const sorted = [...stages].sort((a, b) => a.min_total_sent - b.min_total_sent)
  let cur = sorted[0]!
  for (const s of sorted) if (totalSent >= s.min_total_sent) cur = s
  return cur
}

export function warmupStatus(totalSent: number, opts: { stages?: WarmupStage[]; slowdownFactor?: number; paused?: boolean } = {}): WarmupStatus {
  const stages = [...(opts.stages ?? DEFAULT_STAGES)].sort((a, b) => a.min_total_sent - b.min_total_sent)
  const stage = stageFor(totalSent, stages)
  const next = stages.find((s) => s.min_total_sent > stage.min_total_sent) ?? null
  const factor = opts.paused ? 0 : Math.min(1, Math.max(0, opts.slowdownFactor ?? 1))
  const effective = Math.floor(stage.per_minute * factor)
  const remaining = next ? Math.max(0, next.min_total_sent - totalSent) : null
  const message = opts.paused
    ? 'Sending paused: bounce or complaint rate is too high'
    : `${stage.label}: up to ${effective} emails a minute` + (next ? ` (${remaining!.toLocaleString('en-US')} more until ${next.per_minute}/min)` : '')
  return { stage, nextStage: next, remainingToNext: remaining, baseLimitPerMinute: stage.per_minute, effectiveLimitPerMinute: effective, paused: !!opts.paused, message }
}

/**
 * How many of `wanted` emails may go out in this minute, given what was already used.
 * (The atomic, multi-worker version of this is the SQL function reserve_email_capacity.)
 */
export function allowedThisMinute(limitPerMinute: number, usedThisMinute: number, wanted: number): number {
  return Math.max(0, Math.min(wanted, limitPerMinute - usedThisMinute))
}

/**
 * Time to deliver `count` emails at the current stage, ignoring stage increases while sending.
 * Used by the spam-protection panel on the Schedule step ("this campaign will take about ...").
 */
export function estimateDurationMinutes(count: number, limitPerMinute: number): number {
  return limitPerMinute <= 0 ? Infinity : Math.ceil(count / limitPerMinute)
}

export interface ReputationThresholds {
  bounce_slowdown_pct: number
  bounce_pause_pct: number
  complaint_slowdown_pct: number
  complaint_pause_pct: number
}

export const DEFAULT_REPUTATION: ReputationThresholds = {
  bounce_slowdown_pct: 2.0,
  bounce_pause_pct: 5.0,
  complaint_slowdown_pct: 0.1,
  complaint_pause_pct: 0.3,
}

export interface ReputationVerdict {
  slowdownFactor: number
  paused: boolean
  reason: string | null
  alert: boolean
}

/**
 * Monitor bounce and spam complaint rates (percent of delivered+bounced over a recent window).
 * Above the slowdown threshold: halve the speed (quarter if it is twice the threshold). Above pause: stop and alert.
 */
export function assessReputation(bouncePct: number, complaintPct: number, t: ReputationThresholds = DEFAULT_REPUTATION): ReputationVerdict {
  if (bouncePct >= t.bounce_pause_pct) return { slowdownFactor: 0, paused: true, reason: `bounce rate ${bouncePct.toFixed(2)}% >= ${t.bounce_pause_pct}%`, alert: true }
  if (complaintPct >= t.complaint_pause_pct) return { slowdownFactor: 0, paused: true, reason: `complaint rate ${complaintPct.toFixed(2)}% >= ${t.complaint_pause_pct}%`, alert: true }
  const bad = bouncePct >= t.bounce_slowdown_pct * 2 || complaintPct >= t.complaint_slowdown_pct * 2
  if (bad) return { slowdownFactor: 0.25, paused: false, reason: 'bounce/complaint rate elevated', alert: true }
  if (bouncePct >= t.bounce_slowdown_pct || complaintPct >= t.complaint_slowdown_pct) {
    return { slowdownFactor: 0.5, paused: false, reason: 'bounce/complaint rate rising', alert: true }
  }
  return { slowdownFactor: 1, paused: false, reason: null, alert: false }
}
