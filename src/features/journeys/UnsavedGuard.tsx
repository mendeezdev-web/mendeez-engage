"use client"

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'

/**
 * While `dirty`, closing / reloading the tab asks the browser to confirm, and clicking a link to another page of the app asks
 * "Leave without saving?" first. (The browser Back button is covered only by the tab-close prompt.)
 */
export function UnsavedGuard({ dirty }: { dirty: boolean }) {
  const router = useRouter()
  const [target, setTarget] = useState<string>()

  useEffect(() => {
    if (!dirty) return
    const beforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return
      const url = new URL(a.href, window.location.href)
      if (url.origin !== window.location.origin) return
      if (url.pathname === window.location.pathname && url.search === window.location.search) return
      e.preventDefault()
      e.stopPropagation()
      setTarget(`${url.pathname}${url.search}${url.hash}`)
    }
    window.addEventListener('beforeunload', beforeUnload)
    document.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener('beforeunload', beforeUnload)
      document.removeEventListener('click', onClick, true)
    }
  }, [dirty])

  return (
    <Dialog open={target !== undefined} onOpenChange={(o) => { if (!o) setTarget(undefined) }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Leave without saving?</DialogTitle>
          <DialogDescription>You have edits that are not saved yet. If you leave now they are lost.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setTarget(undefined)}>Stay and keep editing</Button>
          <Button variant="destructive" onClick={() => { const t = target; setTarget(undefined); if (t) router.push(t) }}>Leave without saving</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
