// Merge tag helpers shared by every designer. Syntax: {{tag}} or {{tag|fallback}}
export const TAG_RE = /\{\{\s*([a-z_]+)\s*(?:\|\s*([^}]*?))?\s*\}\}/g

export interface FillResult { text: string; empty: string[] }

/** Replace merge tags with real values (or the fallback). `empty` lists tags that ended up blank. */
export function fillTags(text: string, vars: Record<string, string>): FillResult {
  const empty: string[] = []
  const out = text.replace(TAG_RE, (_m, tag: string, fb?: string) => {
    const v = vars[tag]
    if (v) return v
    if (fb) return fb
    empty.push(tag)
    return ''
  })
  return { text: out, empty }
}

export function listTags(text: string): { tag: string; fallback?: string }[] {
  const res: { tag: string; fallback?: string }[] = []
  for (const m of text.matchAll(TAG_RE)) res.push({ tag: m[1], fallback: m[2] })
  return res
}

export function isValidEmail(s: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim())
}

export function stripHtml(html: string) {
  return html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
}

export function esc(s: unknown) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

let counter = 0
/** Random id: ONLY call from event handlers / effects, never during render. */
export function uid(prefix = 'x') {
  counter += 1
  return `${prefix}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`
}
/** Deterministic id generator for seeds (safe during render / SSR). */
export function seedIds(prefix: string) {
  let n = 0
  return () => `${prefix}${++n}`
}
