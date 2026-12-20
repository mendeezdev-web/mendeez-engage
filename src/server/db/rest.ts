// Minimal typed PostgREST client for Supabase (service role). Business code depends on the `Db` interface only,
// so tests can inject an in-memory implementation (src/server/testing/memdb.ts).
// Framework-agnostic and free of `server-only` so vitest can import it; the service-role key is read ONLY in ./client.ts.

export type Prim = string | number | boolean | null
export type Cond = Prim | { in: Prim[] } | { neq?: Prim; gt?: Prim; gte?: Prim; lt?: Prim; lte?: Prim; like?: string; is?: null | boolean; notNull?: true }
export type Where = Record<string, Cond | undefined>

export interface SelectOpts {
  where?: Where
  columns?: string
  order?: [string, 'asc' | 'desc']
  limit?: number
  offset?: number
}

export interface Db {
  select<T = Record<string, unknown>>(table: string, opts?: SelectOpts): Promise<T[]>
  insert<T = Record<string, unknown>>(table: string, rows: Record<string, unknown> | Record<string, unknown>[], opts?: { onConflict?: string; ignoreDuplicates?: boolean }): Promise<T[]>
  update<T = Record<string, unknown>>(table: string, where: Where, patch: Record<string, unknown>): Promise<T[]>
  delete(table: string, where: Where): Promise<void>
  rpc<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<T>
  count(table: string, where?: Where): Promise<number>
}

/** Upper bound for one PostgREST call: a hung DB connection must not pin a worker until the platform kills the whole invocation. */
export const DB_TIMEOUT_MS = 15_000

/**
 * Error from PostgREST. The message carries only method, TABLE (never the query string), status and the Postgres error code:
 * filters hold phone numbers / emails and Postgres error bodies echo key values ("Key (phone_e164)=(+92...) already exists"), and
 * errors end up in platform logs. The raw body is kept on a NON-ENUMERABLE field for code that needs it; it is never logged.
 */
export class DbError extends Error {
  /** Postgres / PostgREST error code when the body is a PostgREST error object (e.g. '23505' unique violation). */
  code?: string
  declare body?: string
  constructor(message: string, public status: number, body?: string) {
    super(message)
    this.name = 'DbError'
    Object.defineProperty(this, 'body', { value: body, enumerable: false, writable: true })
    try {
      const parsed = body ? (JSON.parse(body) as { code?: unknown }) : null
      if (parsed && typeof parsed.code === 'string') this.code = parsed.code
    } catch { /* body is not JSON */ }
  }
}

function dbError(method: string, path: string, status: number, body: string): DbError {
  const table = /^\/?(rpc\/)?([A-Za-z0-9_]+)/.exec(path)
  const target = table ? `${table[1] ? 'rpc ' : ''}${table[2]}` : 'unknown'
  const code = (() => { try { const c = (JSON.parse(body) as { code?: unknown }).code; return typeof c === 'string' ? ` [${c}]` : '' } catch { return '' } })()
  return new DbError(`Supabase ${method} ${target} -> ${status}${code}`, status, body)
}

/** Postgres unique violation (PostgREST 409 / code 23505; the in-memory test db throws a 409 error too). */
export function isUniqueViolation(e: unknown): boolean {
  const x = e as { code?: string; status?: number } | null
  return !!x && (x.code === '23505' || x.status === 409)
}

const enc = encodeURIComponent

/**
 * `undefined` in a filter used to be dropped silently, turning `{ id: undefined }` into "every row" (the first COD row of the table for
 * `one()`, every row for update/delete). Single-row lookups, updates and deletes must name every filter column with a real value.
 */
export function assertDefinedFilter(table: string, where: Where | undefined): void {
  const bad = Object.entries(where ?? {}).filter(([, v]) => v === undefined).map(([k]) => k)
  if (bad.length) throw new DbError(`refusing ${table} query: undefined filter value for ${bad.join(', ')}`, 400)
}

function filterParams(where: Where | undefined): string[] {
  const out: string[] = []
  for (const [col, c] of Object.entries(where ?? {})) {
    if (c === undefined) continue
    if (c === null) out.push(`${col}=is.null`)
    else if (typeof c !== 'object') out.push(`${col}=eq.${enc(String(c))}`)
    else {
      if ('in' in c) out.push(`${col}=in.(${c.in.map((v) => enc(`"${String(v).replace(/"/g, '\\"')}"`)).join(',')})`)
      if ('neq' in c && c.neq !== undefined) out.push(`${col}=neq.${enc(String(c.neq))}`)
      if ('gt' in c && c.gt !== undefined) out.push(`${col}=gt.${enc(String(c.gt))}`)
      if ('gte' in c && c.gte !== undefined) out.push(`${col}=gte.${enc(String(c.gte))}`)
      if ('lt' in c && c.lt !== undefined) out.push(`${col}=lt.${enc(String(c.lt))}`)
      if ('lte' in c && c.lte !== undefined) out.push(`${col}=lte.${enc(String(c.lte))}`)
      if ('like' in c && c.like !== undefined) out.push(`${col}=ilike.${enc(c.like.replace(/%/g, '*'))}`)
      if ('is' in c && c.is !== undefined) out.push(`${col}=is.${c.is === null ? 'null' : c.is}`)
      if ('notNull' in c && c.notNull) out.push(`${col}=not.is.null`)
    }
  }
  return out
}

export interface DbConfig {
  /** https://<project>.supabase.co */
  url: string
  /** Service-role key. Only ./client.ts reads it from the environment. */
  serviceKey: string
}

export function createDb(cfg: DbConfig): Db {
  const base = `${cfg.url.replace(/\/$/, '')}/rest/v1`
  const headers = (extra?: Record<string, string>): Record<string, string> => ({
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    'Content-Type': 'application/json',
    ...extra,
  })

  async function call<T>(url: string, init: RequestInit): Promise<T> {
    const res = await fetch(url, { ...init, cache: 'no-store', signal: init.signal ?? AbortSignal.timeout(DB_TIMEOUT_MS) })
    const text = await res.text()
    if (!res.ok) throw dbError(init.method ?? 'GET', url.replace(base, ''), res.status, text)
    return (text ? JSON.parse(text) : null) as T
  }

  return {
    select(table, opts = {}) {
      const q = [`select=${enc(opts.columns ?? '*')}`, ...filterParams(opts.where)]
      if (opts.order) q.push(`order=${opts.order[0]}.${opts.order[1]}`)
      if (opts.limit !== undefined) q.push(`limit=${opts.limit}`)
      if (opts.offset !== undefined) q.push(`offset=${opts.offset}`)
      return call(`${base}/${table}?${q.join('&')}`, { method: 'GET', headers: headers() })
    },
    insert(table, rows, opts = {}) {
      const q: string[] = []
      if (opts.onConflict) q.push(`on_conflict=${enc(opts.onConflict)}`)
      const prefer = ['return=representation']
      if (opts.onConflict) prefer.push(opts.ignoreDuplicates ? 'resolution=ignore-duplicates' : 'resolution=merge-duplicates')
      else if (opts.ignoreDuplicates) prefer.push('resolution=ignore-duplicates')
      return call(`${base}/${table}${q.length ? '?' + q.join('&') : ''}`, {
        method: 'POST',
        headers: headers({ Prefer: prefer.join(',') }),
        body: JSON.stringify(rows),
      })
    },
    async update(table, where, patch) {
      assertDefinedFilter(table, where)
      const q = filterParams(where)
      if (!q.length) throw new DbError(`refusing to update every row of ${table}: empty filter`, 400)
      return call(`${base}/${table}?${q.join('&')}`, { method: 'PATCH', headers: headers({ Prefer: 'return=representation' }), body: JSON.stringify(patch) })
    },
    async delete(table, where) {
      assertDefinedFilter(table, where)
      if (!filterParams(where).length) throw new DbError(`refusing to delete every row of ${table}: empty filter`, 400)
      await call(`${base}/${table}?${filterParams(where).join('&')}`, { method: 'DELETE', headers: headers() })
    },
    async count(table, where) {
      const res = await fetch(`${base}/${table}?select=*${filterParams(where).map((f) => '&' + f).join('')}`, { method: 'HEAD', headers: headers({ Prefer: 'count=exact' }), cache: 'no-store', signal: AbortSignal.timeout(DB_TIMEOUT_MS) })
      if (!res.ok) throw new DbError(`Supabase count ${table} -> ${res.status}`, res.status)
      return Number(/\/(\d+)$/.exec(res.headers.get('content-range') ?? '')?.[1] ?? 0)
    },
    rpc(fn, args = {}) {
      return call(`${base}/rpc/${fn}`, { method: 'POST', headers: headers(), body: JSON.stringify(args) })
    },
  }
}

export async function one<T>(db: Db, table: string, where: Where): Promise<T | null> {
  assertDefinedFilter(table, where)
  const rows = await db.select<T>(table, { where, limit: 1 })
  return rows[0] ?? null
}

/** Reads every row by paging (PostgREST caps a response at 1000 rows by default). */
export async function selectAll<T>(db: Db, table: string, opts: Omit<SelectOpts, 'limit' | 'offset'> = {}, pageSize = 1000, maxRows = 200_000): Promise<T[]> {
  const out: T[] = []
  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const page = await db.select<T>(table, { ...opts, limit: pageSize, offset })
    out.push(...page)
    if (page.length < pageSize) break
  }
  return out
}
