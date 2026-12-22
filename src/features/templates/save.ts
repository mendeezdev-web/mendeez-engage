"use client"
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api-client'
import { designerPath, templateUrl, TEMPLATES_API, type SavePayload, type TemplateChannel, type TemplateFull } from './api'
import { clockNow } from './ui'

export type SaveState = 'idle' | 'saving' | 'saved' | 'error'
export interface SaveInfo { state: SaveState; at: string | null; error: string | null }

const DEBOUNCE_MS = 1200

/**
 * Autosave of a designer to the database. The first change of a new template creates the row (POST) and moves the address bar to its
 * real id; later changes PATCH it. Saves never overlap: a change made while one is in flight is saved right after. Nothing is sent
 * until the design differs from what was loaded, so opening a template never rewrites it.
 */
export function useTemplateSave(opts: {
  channel: TemplateChannel
  /** database id of the template being edited, null for a new one */
  initialId: string | null
  /** false while the template is locked (for example WhatsApp pending review) */
  enabled: boolean
  build: () => SavePayload
  deps: unknown[]
  onSaved?: (row: TemplateFull) => void
}) {
  const [id, setId] = useState<string | null>(opts.initialId)
  const [info, setInfo] = useState<SaveInfo>({ state: 'idle', at: null, error: null })
  const idRef = useRef(opts.initialId)
  const latest = useRef(opts)
  latest.current = opts
  const baseline = useRef<string | null>(null) // JSON of the last payload the database has (or the loaded one)
  const inFlight = useRef<Promise<void> | null>(null)
  const again = useRef(false)
  const failed = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const flush = useCallback(async (force = false): Promise<void> => {
    if (inFlight.current) { again.current = true; return inFlight.current }
    const run = async () => {
      do {
        again.current = false
        const { build, channel, enabled, onSaved } = latest.current
        if (!enabled) return
        const payload = build()
        const snap = JSON.stringify(payload)
        if (snap === baseline.current && !(force && idRef.current === null)) return
        setInfo((s) => ({ ...s, state: 'saving', error: null }))
        failed.current = false
        const r = idRef.current
          ? await api.patch<TemplateFull>(templateUrl(idRef.current), payload)
          : await api.post<TemplateFull>(TEMPLATES_API, { ...payload, channel })
        if (!r.ok) { failed.current = true; setInfo((s) => ({ ...s, state: 'error', error: r.error })); return }
        baseline.current = snap
        if (!idRef.current) {
          idRef.current = r.data.id
          setId(r.data.id)
          const path = designerPath(channel, r.data.id)
          if (path) window.history.replaceState(window.history.state, '', path) // same page, real address; no remount
        }
        onSaved?.(r.data)
        setInfo({ state: 'saved', at: clockNow(), error: null })
      } while (again.current)
    }
    inFlight.current = run().finally(() => { inFlight.current = null })
    return inFlight.current
  }, [])

  // debounce on every change of the design
  const armed = useRef(false)
  useEffect(() => {
    if (!armed.current) { armed.current = true; baseline.current = JSON.stringify(latest.current.build()); return } // the loaded design is the baseline
    if (!opts.enabled) return
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => { void flush() }, DEBOUNCE_MS)
    return () => { if (timer.current) clearTimeout(timer.current) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opts.enabled, ...opts.deps])

  /** Save right now (before submitting or leaving). Resolves with the database id, or null when saving failed. */
  const saveNow = useCallback(async (): Promise<string | null> => {
    if (timer.current) clearTimeout(timer.current)
    await flush(true)
    return failed.current ? null : idRef.current
  }, [flush])

  return { id, info, saveNow }
}
