// Test double for the social / live-chat inbox tests: MemoryDb plus what the real database does that it does not.
//  * `like` filters (PostgREST ilike), merge_customers (moves identities, conversations, visitors; retires the secondary profile) and
//    rate_limit_hit (fixed counter per bucket + key). Never imported by application code.
import { randomUUID } from 'node:crypto'
import type { SelectOpts } from '../db/rest'
import { MemoryDb } from '../testing/memdb'

type Row = Record<string, unknown>

export class InboxTestDb extends MemoryDb {
  limits = new Map<string, number>()

  /** Real tables hand out uuids; the routes validate them. */
  override async insert<T>(table: string, rows: Row | Row[], opts: { onConflict?: string; ignoreDuplicates?: boolean } = {}): Promise<T[]> {
    const withIds = (Array.isArray(rows) ? rows : [rows]).map((r) => ({ id: randomUUID(), ...r }))
    return super.insert<T>(table, Array.isArray(rows) ? withIds : withIds[0]!, opts)
  }

  override async select<T>(table: string, opts: SelectOpts = {}): Promise<T[]> {
    const likes = Object.entries(opts.where ?? {}).filter(([, c]) => c && typeof c === 'object' && 'like' in c)
    if (!likes.length) return super.select<T>(table, opts)
    const rest = Object.fromEntries(Object.entries(opts.where ?? {}).filter(([k]) => !likes.some(([l]) => l === k)))
    const rows = await super.select<Row>(table, { ...opts, where: rest, limit: undefined })
    return rows.filter((r) => likes.every(([k, c]) => String(r[k] ?? '').toLowerCase().includes(String((c as { like: string }).like).replace(/%/g, '').toLowerCase()))).slice(0, opts.limit ?? 1000) as T[]
  }

  override async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    if (fn === 'rate_limit_hit') {
      const k = `${args.p_bucket}:${args.p_key}`
      const n = (this.limits.get(k) ?? 0) + 1
      this.limits.set(k, n)
      this.rpcCalls.push({ fn, args })
      return (n <= Number(args.p_limit)) as T
    }
    if (fn === 'merge_customers') {
      this.rpcCalls.push({ fn, args })
      const [p, s] = [args.p_primary, args.p_secondary]
      const sec = this.rows('customers').find((c) => c.id === s)
      const pri = this.rows('customers').find((c) => c.id === p)
      if (!sec || !pri || sec.merged_into) throw new Error('secondary customer not found or already merged')
      for (const col of ['name', 'phone_e164', 'email']) pri[col] = pri[col] ?? sec[col]
      sec.merged_into = p
      for (const t of ['customer_identities', 'conversations', 'visitors', 'messages']) for (const r of this.rows(t)) if (r.customer_id === s) r.customer_id = p
      return p as T
    }
    return super.rpc<T>(fn, args)
  }
}
