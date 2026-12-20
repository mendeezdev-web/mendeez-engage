// Only same-origin relative paths; anything else (//host, /\host, https://x) falls back to the role home.
export function safeNext(next: string): string | null {
  if (!next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return null
  try {
    const u = new URL(next, 'http://x')
    return u.origin === 'http://x' ? u.pathname + u.search : null
  } catch {
    return null
  }
}
