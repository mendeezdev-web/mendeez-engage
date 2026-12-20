// In-memory queue with pgmq semantics (visibility timeout, read_ct, delayed send). Used by tests and local experiments.
import type { Queue, QueueMessage, QueueName } from './queue'

interface Stored { msgId: number; readCt: number; enqueuedAt: number; visibleAt: number; body: unknown }

export class MemoryQueue implements Queue {
  private queues = new Map<string, Stored[]>()
  private archived = new Map<string, Stored[]>()
  private seq = 0
  constructor(public now: () => number = Date.now) {}

  private q(name: string): Stored[] {
    if (!this.queues.has(name)) this.queues.set(name, [])
    return this.queues.get(name)!
  }

  async send(queue: QueueName, body: unknown, delaySeconds = 0): Promise<number> {
    const t = this.now()
    const m: Stored = { msgId: ++this.seq, readCt: 0, enqueuedAt: t, visibleAt: t + Math.max(0, delaySeconds) * 1000, body: JSON.parse(JSON.stringify(body)) }
    this.q(queue).push(m)
    return m.msgId
  }

  async sendBatch(queue: QueueName, bodies: unknown[], delaySeconds = 0): Promise<number[]> {
    const ids: number[] = []
    for (const b of bodies) ids.push(await this.send(queue, b, delaySeconds))
    return ids
  }

  async read<T>(queue: QueueName, vtSeconds: number, qty: number): Promise<QueueMessage<T>[]> {
    const t = this.now()
    const out: QueueMessage<T>[] = []
    for (const m of this.q(queue)) {
      if (out.length >= qty) break
      if (m.visibleAt > t) continue
      m.visibleAt = t + vtSeconds * 1000
      m.readCt++
      out.push({ msgId: m.msgId, readCt: m.readCt, enqueuedAt: new Date(m.enqueuedAt).toISOString(), body: m.body as T })
    }
    return out
  }

  async delete(queue: QueueName, msgId: number): Promise<void> {
    this.queues.set(queue, this.q(queue).filter((m) => m.msgId !== msgId))
  }

  async archive(queue: QueueName, msgId: number): Promise<void> {
    const m = this.q(queue).find((x) => x.msgId === msgId)
    if (m) {
      this.archived.set(queue, [...(this.archived.get(queue) ?? []), m])
      await this.delete(queue, msgId)
    }
  }

  async setVt(queue: QueueName, msgId: number, vtSeconds: number): Promise<void> {
    const m = this.q(queue).find((x) => x.msgId === msgId)
    if (m) m.visibleAt = this.now() + vtSeconds * 1000
  }

  async requeue(queue: QueueName, msgId: number, body: unknown, delaySeconds: number): Promise<void> {
    await this.send(queue, body, delaySeconds)
    await this.delete(queue, msgId)
  }

  async deadLetter(queue: QueueName, msgId: number, reason: string): Promise<void> {
    const m = this.q(queue).find((x) => x.msgId === msgId)
    if (!m) return
    await this.send('dead_letter', { source: queue, body: m.body, reason, read_ct: m.readCt })
    await this.delete(queue, msgId)
  }

  // ---- test helpers
  /** Messages still in the queue (visible or not). */
  all(queue: QueueName): Array<{ msgId: number; readCt: number; body: unknown; visibleInMs: number }> {
    return this.q(queue).map((m) => ({ msgId: m.msgId, readCt: m.readCt, body: m.body, visibleInMs: Math.max(0, m.visibleAt - this.now()) }))
  }
  depth(queue: QueueName): number { return this.q(queue).length }
  archivedBodies(queue: QueueName): unknown[] { return (this.archived.get(queue) ?? []).map((m) => m.body) }
}
