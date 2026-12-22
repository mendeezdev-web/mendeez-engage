"use client"

// Browser-side helpers for calling our own /api/admin/* routes (the signed mdz_session cookie is sent automatically).
// Every call resolves; it never throws. Check `ok`, then use `data` or `error`.
import { useCallback, useEffect, useRef, useState } from 'react'

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string; status: number }

async function request<T>(method: string, url: string, body?: unknown): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await res.text()
    const parsed: unknown = text ? JSON.parse(text) : null
    if (!res.ok) {
      const msg = (parsed as { error?: string } | null)?.error
      return { ok: false, status: res.status, error: msg ?? (res.status === 401 ? 'Please sign in again.' : res.status === 403 ? 'Your role cannot do this.' : 'Something went wrong. Try again.') }
    }
    return { ok: true, data: parsed as T }
  } catch {
    return { ok: false, status: 0, error: 'Could not reach the server. Check your connection and try again.' }
  }
}

export const api = {
  get: <T,>(url: string) => request<T>('GET', url),
  post: <T,>(url: string, body?: unknown) => request<T>('POST', url, body ?? {}),
  patch: <T,>(url: string, body: unknown) => request<T>('PATCH', url, body),
  put: <T,>(url: string, body: unknown) => request<T>('PUT', url, body),
  del: <T = unknown,>(url: string) => request<T>('DELETE', url),
}

/** Build "/path?a=1&b=2", skipping empty values. */
export function withQuery(path: string, params: Record<string, string | number | boolean | null | undefined>): string {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v))
  const s = q.toString()
  return s ? `${path}?${s}` : path
}

export interface QueryState<T> { data: T | undefined; error: string | null; loading: boolean; reload: () => void }

/** Load JSON from `url` (null = do not load yet). Reloads when the url changes; `reload()` fetches again. */
export function useApiQuery<T>(url: string | null): QueryState<T> {
  const [data, setData] = useState<T | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState<boolean>(url !== null)
  const [tick, setTick] = useState(0)
  const latest = useRef(0)

  useEffect(() => {
    if (url === null) { setLoading(false); return }
    const id = ++latest.current
    setLoading(true)
    void api.get<T>(url).then((r) => {
      if (id !== latest.current) return // a newer request replaced this one
      if (r.ok) { setData(r.data); setError(null) } else setError(r.error)
      setLoading(false)
    })
  }, [url, tick])

  const reload = useCallback(() => setTick((t) => t + 1), [])
  return { data, error, loading, reload }
}
