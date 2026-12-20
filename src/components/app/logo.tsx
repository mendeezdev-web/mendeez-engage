'use client'

import { useState } from 'react'
import Image from 'next/image'
import { cn } from '@/lib/utils'
import { LOGO_ASPECT, LOGO_MARK_SRC, LOGO_SRC, LOGO_WHITE_ASPECT, LOGO_WHITE_SRC } from './brand'

/**
 * Official Mendeez wordmark from public/brand/ via next/image. Never redrawn.
 * Props: height (px, default 24), variant ('auto' follows the theme: dark wordmark in light mode, white in dark mode;
 * 'white' always white, for the primary-colour panel; 'dark' always dark), className.
 */
export function Logo({ height = 24, variant = 'auto', className }: { height?: number; variant?: 'auto' | 'dark' | 'white'; className?: string }) {
  const img = (src: string, aspect: number) => (
    <Image src={src} alt="Mendeez" width={Math.round(height * aspect)} height={height} unoptimized priority className={cn('object-contain', className)} style={{ height, width: 'auto' }} />
  )
  if (variant === 'white') return img(LOGO_WHITE_SRC, LOGO_WHITE_ASPECT)
  if (variant === 'dark') return img(LOGO_SRC, LOGO_ASPECT)
  return (
    <>
      <span className="dark:hidden">{img(LOGO_SRC, LOGO_ASPECT)}</span>
      <span className="hidden dark:inline">{img(LOGO_WHITE_SRC, LOGO_WHITE_ASPECT)}</span>
    </>
  )
}

/**
 * Square mark for tight spots. Renders nothing until public/brand/mendeez-mark.png is supplied
 * (the supplied artwork is a wide wordmark only, so no mark is invented).
 */
export function LogoMark({ size = 28, className }: { size?: number; className?: string }) {
  const [missing, setMissing] = useState(false)
  if (missing) return null
  return <Image src={LOGO_MARK_SRC} alt="Mendeez" width={size} height={size} unoptimized onError={() => setMissing(true)} className={cn('object-contain', className)} />
}
