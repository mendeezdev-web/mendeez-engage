"use client"
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Template } from '@/data/types'
import { clockNow } from './ui'
import { upsertUserTemplate } from './store'

interface H<T> { past: T[]; present: T; future: T[] }

/** Undo/redo state. Pass a `key` to coalesce rapid edits (typing, slider drags) into one undo step. */
export function useHistory<T>(initial: T | (() => T)) {
  const [h, setH] = useState<H<T>>(() => ({ past: [], present: typeof initial === 'function' ? (initial as () => T)() : initial, future: [] }))
  const last = useRef({ key: '', t: 0 })

  const set = useCallback((updater: T | ((p: T) => T), key?: string) => {
    const now = Date.now()
    const coalesce = !!key && last.current.key === key && now - last.current.t < 1200
    last.current = { key: key ?? '', t: now }
    setH((s) => {
      const next = typeof updater === 'function' ? (updater as (p: T) => T)(s.present) : updater
      if (next === s.present) return s
      if (coalesce) return { past: s.past, present: next, future: [] }
      return { past: [...s.past.slice(-99), s.present], present: next, future: [] }
    })
  }, [])
  const undo = useCallback(() => {
    last.current = { key: '', t: 0 }
    setH((s) => (s.past.length ? { past: s.past.slice(0, -1), present: s.past[s.past.length - 1], future: [s.present, ...s.future] } : s))
  }, [])
  const redo = useCallback(() => {
    last.current = { key: '', t: 0 }
    setH((s) => (s.future.length ? { past: [...s.past, s.present], present: s.future[0], future: s.future.slice(1) } : s))
  }, [])
  const reset = useCallback((v: T) => setH({ past: [], present: v, future: [] }), [])
  const canUndo = h.past.length > 0
  const canRedo = h.future.length > 0
  return useMemo(() => ({ state: h.present, set, undo, redo, reset, canUndo, canRedo }), [h.present, set, undo, redo, reset, canUndo, canRedo])
}

/** 700ms debounced localStorage autosave of a designer draft. `build` returns the JSON to store and, for a brand-new template, its library entry. */
export function useDraft(loaded: boolean, key: string, build: () => { value: unknown; tpl?: Template }, deps: unknown[]) {
  const [lastSaved, setLastSaved] = useState<string | null>(null)
  const first = useRef(true)
  useEffect(() => {
    if (!loaded) return
    if (first.current) { first.current = false; return }
    const t = setTimeout(() => {
      const { value, tpl } = build()
      try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* quota */ }
      if (tpl) upsertUserTemplate(tpl)
      setLastSaved(clockNow())
    }, 700)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, key, ...deps])
  return lastSaved
}
