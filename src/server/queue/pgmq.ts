// pgmq over the public.queue_* SECURITY DEFINER wrappers (EXECUTE granted to service_role only; the pgmq schema is not
// exposed through PostgREST). Argument names live in ./rpc.ts.
import type { Db } from '../db/rest'
import type { Queue, QueueMessage, QueueMetrics, QueueName } from './queue'
import { sql } from './rpc'

export class PgmqQueue implements Queue {
  constructor(private db: Db) {}
  send(queue: QueueName, body: unknown, delaySeconds = 0): Promise<number | null> { return sql.queueSend(this.db, queue, body, delaySeconds) }
  sendBatch(queue: QueueName, bodies: unknown[], delaySeconds = 0): Promise<number[]> { return bodies.length ? sql.queueSendBatch(this.db, queue, bodies, delaySeconds) : Promise.resolve([]) }
  read<T = unknown>(queue: QueueName, vtSeconds: number, qty: number): Promise<QueueMessage<T>[]> { return sql.queueRead<T>(this.db, queue, vtSeconds, qty) }
  delete(queue: QueueName, msgId: number): Promise<void> { return sql.queueDelete(this.db, queue, msgId) }
  archive(queue: QueueName, msgId: number): Promise<void> { return sql.queueArchive(this.db, queue, msgId) }
  setVt(queue: QueueName, msgId: number, vtSeconds: number): Promise<void> { return sql.queueSetVt(this.db, queue, msgId, vtSeconds) }
  async requeue(queue: QueueName, msgId: number, body: unknown, delaySeconds: number): Promise<void> { await sql.queueRequeue(this.db, queue, msgId, body, delaySeconds) }
  deadLetter(queue: QueueName, msgId: number, reason: string): Promise<void> { return sql.queueDeadLetter(this.db, queue, msgId, reason) }
  metrics(name?: QueueName): Promise<QueueMetrics[]> { return sql.queueMetrics(this.db, name) }
}
