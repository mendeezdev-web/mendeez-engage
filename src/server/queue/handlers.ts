// One handler per queue. Handlers hold the business logic only; acking, retry backoff, dead-lettering and time budgets
// belong to drain.ts. A handler that returns has finished the message; a handler that throws gets it retried.
import type { Db } from '../db/rest'
import type { DeadLetterJob, Env, JourneyJob, SendJob, WebhookRetryJob } from '../types'
import { processSendJob } from '../core/send'
import { deliverOmsOutboxItem } from '../core/oms'
import { deliverOutgoing } from '../core/webhooks-out'
import { processEnrollment } from '../jobs/journeys'
import { notify } from '../core/notify'
import type { QueueMessage, QueueName } from './queue'

export interface HandlerDeps { db: Db; env: Env }
export interface HandlerCtl {
  /** Re-enqueue the same body after N seconds and finish the current message (does not use the retry budget). */
  requeue(delaySeconds: number): Promise<void>
}
export type Handler = (deps: HandlerDeps, msg: QueueMessage<any>, ctl: HandlerCtl) => Promise<void>

const handleSend: Handler = async ({ env, db }, msg, ctl) => {
  const job = msg.body as SendJob
  await processSendJob(env, db, job, { requeue: (s) => ctl.requeue(s) })
}

const handleJourneyStep: Handler = async ({ env, db }, msg) => {
  await processEnrollment(env, db, (msg.body as JourneyJob).enrollmentId)
}

const handleWebhookRetry: Handler = async ({ env, db }, msg, ctl) => {
  const job = msg.body as WebhookRetryJob
  const r = job.kind === 'oms' ? await deliverOmsOutboxItem(env, db, job.id) : await deliverOutgoing(db, job.id)
  if (r.outcome === 'retry') await ctl.requeue(r.retryAfterSeconds) // exponential backoff = queue delay
}

/** Marks whatever the poisoned job pointed at as failed (so nothing disappears silently) and alerts the team. */
export async function handleDeadLetterJob(deps: HandlerDeps, job: DeadLetterJob): Promise<void> {
  const { db, env } = deps
  const now = new Date().toISOString()
  const body = (job.body ?? {}) as Record<string, unknown>
  const reason = job.reason || 'dead-lettered after repeated consumer errors'
  switch (job.source) {
    case 'send':
      if (typeof body.messageId === 'string') {
        await db.update('messages', { id: body.messageId, status: { in: ['queued', 'sending'] } }, { status: 'failed', failed_at: now, status_reason: 'dead-lettered after repeated consumer errors', locked_until: null })
      }
      break
    case 'webhook_retry':
      if (typeof body.id === 'string') {
        if (body.kind === 'oms') await db.update('oms_outbox', { id: body.id, status: 'pending' }, { status: 'failed', last_error: reason.slice(0, 300) })
        else await db.update('webhook_deliveries', { id: body.id, status: 'pending' }, { status: 'failed' })
      }
      break
    case 'journey_step':
      if (typeof body.enrollmentId === 'string') {
        await db.update('journey_enrollments', { id: body.enrollmentId, status: { in: ['active', 'waiting'] } }, { status: 'failed', last_error: reason.slice(0, 300), next_run_at: null })
      }
      break
  }
  await notify(env, db, { type: 'queue_dead_letter', title: `Queue "${job.source}": a job was dead-lettered`, body: reason.slice(0, 300), severity: 'warning' }).catch(() => undefined)
}

const handleDeadLetter: Handler = async (deps, msg) => {
  await handleDeadLetterJob(deps, msg.body as DeadLetterJob)
}

export const HANDLERS: Record<QueueName, Handler> = {
  send: handleSend,
  journey_step: handleJourneyStep,
  webhook_retry: handleWebhookRetry,
  dead_letter: handleDeadLetter,
}
