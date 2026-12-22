"use client"

// Load one settings group from /api/admin/settings/<group>, edit it as a draft, save it explicitly.
// The draft is separate from what the server returned, so "unsaved changes" is exact, and leaving the page with edits asks first.
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { api, useApiQuery } from '@/lib/api-client'

export type GroupResponse<T> = { value: T; stored: boolean; updated_at: string | null }

export interface GroupForm<T, R = GroupResponse<T>> {
  loading: boolean
  error: string | null
  reload: () => void
  /** Server response (extras such as warm-up state or the tracking key come with it). */
  response: R | undefined
  /** The value being edited, null until loaded. */
  value: T | null
  set: (update: (draft: T) => T) => void
  dirty: boolean
  saving: boolean
  saveError: string | null
  savedAt: number | null
  save: () => Promise<boolean>
  discard: () => void
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Warn before the tab closes or an in-app link is followed while there are unsaved edits. */
export function useUnsavedGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return
    const beforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || a.target === '_blank' || a.origin !== window.location.origin) return
      if (a.pathname === window.location.pathname && a.search === window.location.search) return
      if (!window.confirm('You have unsaved changes. Leave this page and lose them?')) { e.preventDefault(); e.stopPropagation() }
    }
    window.addEventListener('beforeunload', beforeUnload)
    document.addEventListener('click', onClick, true)
    return () => { window.removeEventListener('beforeunload', beforeUnload); document.removeEventListener('click', onClick, true) }
  }, [dirty])
}

export function useSettingsGroup<T, R extends GroupResponse<T> = GroupResponse<T>>(group: string, opts: { validate?: (draft: T) => string | null; label?: string } = {}): GroupForm<T, R> {
  const url = `/api/admin/settings/${group}`
  const q = useApiQuery<R>(url)
  const [draft, setDraft] = useState<T | null>(null) // null = untouched
  const [savedResponse, setSavedResponse] = useState<R | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState<number | null>(null)

  const response = savedResponse ?? q.data
  const value = draft ?? response?.value ?? null
  const dirty = draft !== null && response !== undefined && !same(draft, response.value)
  useUnsavedGuard(dirty)

  const set = useCallback((update: (d: T) => T) => {
    setSaveError(null)
    setDraft((d) => {
      const current = d ?? savedResponse?.value ?? q.data?.value
      return current === undefined ? d : update(structuredClone(current))
    })
  }, [savedResponse, q.data])

  const save = useCallback(async () => {
    if (draft === null || saving) return false
    const problem = opts.validate?.(draft) ?? null
    if (problem) { setSaveError(problem); toast.error(problem); return false }
    setSaving(true); setSaveError(null)
    const r = await api.put<R>(url, draft)
    setSaving(false)
    if (!r.ok) { setSaveError(r.error); toast.error(r.error); return false }
    setSavedResponse((prev) => ({ ...(prev ?? q.data ?? {}), ...r.data }) as R)
    setDraft(null); setSavedAt(Date.now())
    toast.success(`${opts.label ?? 'Settings'} saved`)
    return true
  }, [draft, saving, opts, url, q.data])

  const discard = useCallback(() => { setDraft(null); setSaveError(null) }, [])
  const reload = useCallback(() => { setDraft(null); setSavedResponse(null); setSaveError(null); q.reload() }, [q])

  return { loading: q.loading && !response, error: response ? null : q.error, reload, response, value, set, dirty, saving, saveError, savedAt, save, discard }
}
