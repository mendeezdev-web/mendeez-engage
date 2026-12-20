// Tiny in-memory implementation of the Db interface for unit tests, including the SQL functions of 0010_queues.sql
// (enqueue_message, claim_message_for_send, release_scheduled_messages, queue_*, reserve_provider_capacity, job locks).
import type { Cond, Db, SelectOpts, Where } from '../db/rest'
import { MemoryQueue } from '../queue/memory'
import type { QueueName } from '../queue/queue'

type Row = Record<string, unknown>

const matches = (row: Row, where?: Where): boolean =>
  Object.entries(where ?? {}).every(([k, c]: [string, Cond | undefined]) => {
    if (c === undefined) return true
    const v = row[k]
    if (c === null) return v === null || v === undefined
    if (typeof c !== 'object') return v === c
    if ('in' in c) return c.in.includes(v as never)
    if ('neq' in c && c.neq !== undefined) return v !== c.neq
    if ('gt' in c && c.gt !== undefined) return (v as string | number) > c.gt!
    if ('gte' in c && c.gte !== undefined) return (v as string | number) >= c.gte!
    if ('lt' in c && c.lt !== undefined) return (v as string | number) < c.lt!
    if ('lte' in c && c.lte !== undefined) return (v as string | number) <= c.lte!
    if ('notNull' in c && c.notNull) return v !== null && v !== undefined
    return true
  })

export class MemoryDb implements Db {
  tables = new Map<string, Row[]>()
  /** pgmq stand-in behind the queue_* RPCs (also usable directly as a `Queue`). */
  queue = new MemoryQueue()
  private providerSeconds = new Map<string, number>()
  private locks = new Map<string, { until: number; holder: string }>()
  rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = []
  private seq = 0
  /** unique constraints used for onConflict / duplicate detection */
  uniques: Record<string, string[]> = { customer_identities: ['type', 'value'], messages: ['idempotency_key'], merge_suggestions: ['customer_a', 'customer_b'] }

  /** column defaults the real tables have (status 'pending', next_attempt_at now() ...) */
  defaults: Record<string, () => Row> = {
    oms_outbox: () => ({ status: 'pending', attempts: 0, next_attempt_at: new Date().toISOString() }),
    cod_confirmations: () => ({ state: 'pending_send', high_risk: false, wa_delivered: false, locked: false, version: 0, first_sent_at: null, reminder_sent_at: null, sms_fallback_sent_at: null, new_address: null, cancel_reason: null }),
    webhook_deliveries: () => ({ status: 'pending', attempts: 0, next_attempt_at: new Date().toISOString() }),
  }

  rows(t: string): Row[] {
    if (!this.tables.has(t)) this.tables.set(t, [])
    return this.tables.get(t)!
  }

  async select<T>(table: string, opts: SelectOpts = {}): Promise<T[]> {
    let r = this.rows(table).filter((x) => matches(x, opts.where))
    if (opts.order) { const [c, d] = opts.order; r = [...r].sort((a, b) => (String(a[c]) < String(b[c]) ? -1 : 1) * (d === 'asc' ? 1 : -1)) }
    return r.slice(opts.offset ?? 0, (opts.offset ?? 0) + (opts.limit ?? 1000)) as T[]
  }

  async insert<T>(table: string, rows: Row | Row[], opts: { onConflict?: string; ignoreDuplicates?: boolean } = {}): Promise<T[]> {
    const out: Row[] = []
    for (const input of Array.isArray(rows) ? rows : [rows]) {
      const keys = opts.onConflict ? opts.onConflict.split(',') : this.uniques[table]
      const dup = keys ? this.rows(table).find((x) => keys.every((k) => x[k] === input[k])) : undefined
      if (dup) {
        if (opts.ignoreDuplicates) continue
        if (opts.onConflict) { Object.assign(dup, input); out.push(dup); continue }
        throw Object.assign(new Error('duplicate key'), { status: 409 })
      }
      const row = { id: `${table}-${++this.seq}`, created_at: new Date().toISOString(), ...(this.defaults[table]?.() ?? {}), ...input }
      this.rows(table).push(row)
      out.push(row)
    }
    return out as T[]
  }

  async update<T>(table: string, where: Where, patch: Row): Promise<T[]> {
    const hit = this.rows(table).filter((x) => matches(x, where))
    for (const h of hit) Object.assign(h, patch)
    return hit as T[]
  }

  async delete(table: string, where: Where): Promise<void> {
    this.tables.set(table, this.rows(table).filter((x) => !matches(x, where)))
  }

  async count(table: string, where?: Where): Promise<number> { return this.rows(table).filter((x) => matches(x, where)).length }

  async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    this.rpcCalls.push({ fn, args })
    const q = args.queue_name as QueueName
    switch (fn) {
      case 'stitch_visitor': {
        let n = 0
        for (const e of this.rows('events')) if (e.anonymous_id === args.p_anonymous && !e.customer_id) { e.customer_id = args.p_customer; n++ }
        return n as T
      }
      case 'consume_frequency_slot': {
        // same rule as the SQL function: refuse when the daily or weekly counter is already at its cap, else bump both
        const get = (type: string, key: unknown) => this.rows('frequency_counters').find((r) => r.customer_id === args.p_customer && r.window_type === type && r.window_key === key)
        const [d, w] = [get('day', args.p_day), get('week', args.p_week)]
        if (Number(d?.count ?? 0) >= Number(args.p_daily) || Number(w?.count ?? 0) >= Number(args.p_weekly)) return false as T
        for (const [type, key, cur] of [['day', args.p_day, d], ['week', args.p_week, w]] as const) {
          if (cur) cur.count = Number(cur.count) + 1
          else this.rows('frequency_counters').push({ customer_id: args.p_customer, window_type: type, window_key: key, count: 1 })
        }
        return true as T
      }
      case 'release_frequency_slot': {
        for (const r of this.rows('frequency_counters')) {
          if (r.customer_id === args.p_customer && ((r.window_type === 'day' && r.window_key === args.p_day) || (r.window_type === 'week' && r.window_key === args.p_week))) r.count = Math.max(0, Number(r.count) - 1)
        }
        return null as T
      }
      case 'reserve_email_capacity': return args.p_wanted as T
      // ---- pgmq wrappers
      case 'queue_send': return (await this.queue.send(q, args.msg, Number(args.delay_seconds ?? 0))) as T
      case 'queue_send_batch': return (await this.queue.sendBatch(q, args.msgs as unknown[], Number(args.delay_seconds ?? 0))) as T
      case 'queue_read': {
        const msgs = await this.queue.read(q, Number(args.vt), Number(args.qty))
        return msgs.map((m) => ({ msg_id: m.msgId, read_ct: m.readCt, enqueued_at: m.enqueuedAt, message: m.body })) as T
      }
      case 'queue_delete': await this.queue.delete(q, Number(args.msg_id)); return true as T
      case 'queue_archive': await this.queue.archive(q, Number(args.msg_id)); return true as T
      case 'queue_set_vt': await this.queue.setVt(q, Number(args.msg_id), Number(args.vt)); return true as T
      case 'queue_requeue': await this.queue.requeue(q, Number(args.msg_id), args.msg, Number(args.delay_seconds ?? 0)); return 1 as T
      case 'queue_dead_letter': await this.queue.deadLetter(q, Number(args.msg_id), String(args.reason ?? '')); return 1 as T
      // ---- send pipeline
      case 'enqueue_message': {
        const row = args.p_row as Row
        if (this.rows('messages').some((m) => m.idempotency_key === row.idempotency_key)) return null as T
        const [ins] = await this.insert<Row>('messages', { attempts: 0, parts: 1, freq_slot_consumed: false, locked_until: null, ...row })
        if (ins!.status === 'queued') await this.queue.send('send', { messageId: ins!.id }, Number(args.p_delay_seconds ?? 0))
        return ins!.id as T
      }
      case 'claim_message_for_send': {
        const m = this.rows('messages').find((x) => x.id === args.p_id)
        const now = Date.now()
        if (!m || !(m.status === 'queued' || (m.status === 'sending' && (!m.locked_until || new Date(m.locked_until as string).getTime() < now)))) return null as T
        m.status = 'sending'
        m.attempts = Number(m.attempts ?? 0) + 1
        m.locked_until = new Date(now + Number(args.p_lease_s) * 1000).toISOString()
        return { ...m } as T
      }
      case 'release_scheduled_messages': {
        const due = this.rows('messages').filter((m) => m.status === 'scheduled' && m.not_before && new Date(m.not_before as string).getTime() <= Date.now()).slice(0, Number(args.p_limit))
        for (const m of due) { m.status = 'queued'; m.queued_at = new Date().toISOString(); await this.queue.send('send', { messageId: m.id }) }
        return due.length as T
      }
      case 'sweep_orphan_messages': {
        const cutoff = Date.now() - Number(args.p_stale_minutes) * 60_000
        const t = (v: unknown) => (v ? new Date(v as string).getTime() : -Infinity)
        const ids = this.rows('messages').filter((m) =>
          (m.status === 'queued' && Math.max(t(m.queued_at), t(m.not_before)) < cutoff) || (m.status === 'sending' && t(m.locked_until) < Date.now() - 120_000),
        ).slice(0, Number(args.p_limit))
        for (const m of ids) { m.status = 'queued'; m.queued_at = new Date().toISOString(); await this.queue.send('send', { messageId: m.id }) }
        return ids.length as T
      }
      case 'sweep_webhook_retries': {
        let n = 0
        for (const [table, kind] of [['oms_outbox', 'oms'], ['webhook_deliveries', 'outgoing']] as const) {
          for (const r of this.rows(table).filter((x) => x.status === 'pending' && new Date(x.next_attempt_at as string).getTime() < Date.now() - Number(args.p_stale_minutes) * 60_000)) {
            r.next_attempt_at = new Date().toISOString()
            await this.queue.send('webhook_retry', { kind, id: r.id })
            n++
          }
        }
        return n as T
      }
      case 'advance_warmup_stage': {
        const state = this.rows('ip_warmup_state')[0] ?? { current_stage: 0, total_sent: 0 }
        const stages = [...this.rows('ip_warmup_stages')].sort((a, b) => Number(b.min_total_sent) - Number(a.min_total_sent))
        const next = Number(stages.find((s) => Number(s.min_total_sent) <= Number(state.total_sent))?.idx ?? 0)
        const prev = Number(state.current_stage ?? 0)
        state.current_stage = next
        return [{ previous_stage: prev, current_stage: next, changed: prev !== next, total_sent: state.total_sent }] as T
      }
      case 'reserve_provider_capacity': {
        const key = `${args.p_provider}:${Math.floor(Date.now() / 1000)}`
        const used = this.providerSeconds.get(key) ?? 0
        const granted = Math.max(0, Math.min(Number(args.p_wanted), Number(args.p_per_second) - used))
        this.providerSeconds.set(key, used + granted)
        return granted as T
      }
      case 'acquire_job_lock': {
        const cur = this.locks.get(String(args.p_name))
        if (cur && cur.until > Date.now()) return false as T
        this.locks.set(String(args.p_name), { until: Date.now() + Number(args.p_ttl_s) * 1000, holder: String(args.p_holder ?? '') })
        return true as T
      }
      case 'release_job_lock': {
        const cur = this.locks.get(String(args.p_name))
        if (cur && (!args.p_holder || cur.holder === args.p_holder)) this.locks.delete(String(args.p_name))
        return null as T
      }
    }
    return null as T
  }
}
