import { Fragment } from 'react'
import { cn } from '@/lib/utils'

const ARABIC_CHAR = '\\u0600-\\u06FF\\u0750-\\u077F\\uFB50-\\uFDFF\\uFE70-\\uFEFF'
const hasArabic = new RegExp(`[${ARABIC_CHAR}]`)
const arabicLetters = new RegExp(`[${ARABIC_CHAR}]`, 'g')
const latinLetters = /[A-Za-z]/g
// A run of Arabic-script text, allowing spaces, digits and Urdu punctuation inside it.
const arabicRun = new RegExp(`([${ARABIC_CHAR}][${ARABIC_CHAR}\\s\\d\\u060C\\u061B\\u061F\\u06D4]*[${ARABIC_CHAR}]|[${ARABIC_CHAR}])`, 'g')

/** True when most letters in the text are Arabic script (so the whole message is an Urdu block). */
export function isUrduBlock(text: string) {
  const ar = text.match(arabicLetters)?.length ?? 0
  if (ar === 0) return false
  const la = text.match(latinLetters)?.length ?? 0
  return ar >= la
}

/** Inline text: Arabic-script runs get their own isolated Urdu span so they do not scramble surrounding English. */
export function InlineText({ text }: { text: string }) {
  if (!hasArabic.test(text)) return <>{text}</>
  const parts = text.split(arabicRun)
  return (
    <>
      {parts.map((p, i) => (
        <Fragment key={i}>{i % 2 === 1 ? <bdi lang="ur" className="urdu">{p}</bdi> : p}</Fragment>
      ))}
    </>
  )
}

/** Message body: an Urdu-majority message is a right-to-left Urdu block; mixed text isolates the Urdu runs inline. */
export function MessageText({ text, className }: { text: string; className?: string }) {
  if (isUrduBlock(text)) {
    return <p dir="rtl" lang="ur" className={cn('urdu whitespace-pre-wrap break-words', className)}>{text}</p>
  }
  return <p className={cn('whitespace-pre-wrap break-words', className)}><InlineText text={text} /></p>
}
