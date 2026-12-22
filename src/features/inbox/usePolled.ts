"use client"

// GET a JSON url now and again every `ms` while the tab is visible (no Realtime yet). Data stays on screen while it refreshes;
// a failed refresh keeps the old data and only sets `stale`. `loading` is true until the first answer for this url.
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api-client'
import { POLL_MS } from './data'

export function usePolled<T>(url: string | null, opts: { ms?: number; keepPrevious?: boolean } = {}) {
  const { ms = POLL_MS, keepPrevious = false } = opts
  const [data, setData] = useState<T | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(url !== null)
  const [stale, setStale] = useState(false)
  const latest = useRef(0)
  const urlRef = useRef(url)
  urlRef.current = url

  const load = useCallback(async () => {
    const target = urlRef.current
    if (target === null) return
    const id = ++latest.current
    const r = await api.get<T>(target)
    if (id !== latest.current) return // a newer request replaced this one
    if (r.ok) { setData(r.data); setError(null); setStale(false) } else { setError(r.error); setStale(true) }
    setLoading(false)
  }, [])

  useEffect(() => {
    if (url === null) { setLoading(false); setData(undefined); return }
    setLoading(true)
    setError(null)
    if (!keepPrevious) setData(undefined)
    void load()
    const tick = () => { if (document.visibilityState === 'visible') void load() }
    const timer = setInterval(tick, ms)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); latest.current++ }
  }, [url, ms, keepPrevious, load])

  return { data, error: data === undefined ? error : null, stale, loading, reload: load }
}
