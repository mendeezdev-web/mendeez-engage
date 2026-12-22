'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { Progress } from '@/components/ui/progress'

/**
 * Thin bar at the top of the window while a page loads. It starts when an internal link is clicked and finishes when the path changes.
 * shortcut: only link clicks start it, not router.push() from buttons; wrap those if they ever feel slow.
 */
export function RouteProgress() {
  const pathname = usePathname()
  const [value, setValue] = useState<number | null>(null)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  const giveUp = useRef<ReturnType<typeof setTimeout> | null>(null)

  const stop = () => {
    if (timer.current) clearInterval(timer.current)
    if (giveUp.current) clearTimeout(giveUp.current)
    timer.current = giveUp.current = null
  }
  const finish = () => {
    stop()
    setValue(100)
    setTimeout(() => setValue(null), 250)
  }

  // the path changed: the page arrived
  useEffect(() => { if (timer.current) finish() }, [pathname]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download') || a.origin !== location.origin) return
      if (a.pathname === location.pathname) return
      stop()
      setValue(8)
      timer.current = setInterval(() => setValue((v) => (v === null ? v : v + (90 - v) * 0.12)), 200)
      giveUp.current = setTimeout(finish, 10_000) // a link that never arrives must not leave the bar hanging
    }
    // capture phase: Next's Link calls preventDefault() on its own click, so a bubbling listener would see every link as handled
    document.addEventListener('click', onClick, true)
    return () => { document.removeEventListener('click', onClick, true); stop() }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  if (value === null) return null
  return <Progress value={value} aria-label="Loading page" className="pointer-events-none fixed inset-x-0 top-0 z-[100] gap-0 [&_[data-slot=progress-track]]:h-0.5 [&_[data-slot=progress-track]]:rounded-none [&_[data-slot=progress-track]]:bg-transparent [&_[data-slot=progress-indicator]]:transition-[width] [&_[data-slot=progress-indicator]]:duration-200" />
}
