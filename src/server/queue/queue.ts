// Queue abstraction. Production = Supabase pgmq (PgmqQueue); tests = MemoryQueue. Business code never talks to pgmq directly,
// so the drain loop can later move into a standalone Node worker without changing any logic.

export const QUEUES = {
  send: 'send',
  journeyStep: 'journey_step',
  webhookRetry: 'webhook_retry',
  deadLetter: 'dead_letter',
} as const
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES]

/** Visibility timeouts (seconds): how long a read message stays invisible while a consumer works on it. */
export const QUEUE_VT: Record<QueueName, number> = { send: 120, journey_step: 60, webhook_retry: 60, dead_letter: 60 }

/** Processing order inside one drain round: time-critical sends first. */
export const DRAIN_ORDER: QueueName[] = [QUEUES.send, QUEUES.journeyStep, QUEUES.webhookRetry, QUEUES.deadLetter]

export interface QueueMessage<T = unknown> {
  msgId: number
  /** How many times the message was read (pgmq read_ct). > 1 means an earlier consumer did not finish. */
  readCt: number
  enqueuedAt: string
  body: T
}

export interface Queue {
  send(queue: QueueName, body: unknown, delaySeconds?: number): Promise<number | null>
  sendBatch(queue: QueueName, bodies: unknown[], delaySeconds?: number): Promise<number[]>
  read<T = unknown>(queue: QueueName, vtSeconds: number, qty: number): Promise<QueueMessage<T>[]>
  /** Remove a finished message. */
  delete(queue: QueueName, msgId: number): Promise<void>
  /** Remove a message but keep a copy in the archive table (pgmq archive). */
  archive(queue: QueueName, msgId: number): Promise<void>
  /** Change how long a message stays invisible (used for retry backoff). */
  setVt(queue: QueueName, msgId: number, vtSeconds: number): Promise<void>
  /** Atomically replace the entry with a delayed copy (does not count as a failed read). */
  requeue(queue: QueueName, msgId: number, body: unknown, delaySeconds: number): Promise<void>
  /** Atomically move the entry to the dead_letter queue as {source, body, reason, read_ct}. */
  deadLetter(queue: QueueName, msgId: number, reason: string): Promise<void>
}

export interface QueueMetrics { queue: string; length: number; newestAgeSec: number | null; oldestAgeSec: number | null; total: number }

/** Delay (seconds) used when a consumer throws: 15s * 2^(readCt-1) with jitter, capped at 1h. */
export function retryDelaySeconds(readCt: number, rand: () => number = Math.random): number {
  const base = Math.min(3600, 15 * 2 ** Math.max(0, readCt - 1))
  return Math.round(base * (0.8 + rand() * 0.4))
}

/** A message read more often than this has crashed or failed too many times: it goes to the dead-letter queue. */
export const MAX_READ_CT = 8
