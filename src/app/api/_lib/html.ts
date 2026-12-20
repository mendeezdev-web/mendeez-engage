import { escapeHtml } from '@/server/core/render'

/** Minimal standalone HTML page used by the unsubscribe and COD confirmation links. */
export const page = (title: string, body: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><body style="font-family:system-ui,sans-serif;max-width:440px;margin:12vh auto;padding:0 20px;text-align:center"><h2>${escapeHtml(title)}</h2>${body}</body>`

export const htmlResponse = (html: string, status = 200) =>
  new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
