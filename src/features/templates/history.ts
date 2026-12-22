"use client"
import { useCallback, useMemo, useRef, useState } from 'react'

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
