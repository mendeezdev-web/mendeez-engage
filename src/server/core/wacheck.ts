// "WhatsApp template check": warn when a draft is likely to be rejected by Meta, before it is submitted.
export interface TemplateDraft { name: string; category: 'marketing' | 'utility'; body: string; header?: { type: string; text?: string } | null; footer?: string | null; buttons?: Array<{ type: string; text: string; url?: string }>; examples?: string[] }
export interface Warning { severity: 'error' | 'warning'; message: string }

export function checkWhatsAppTemplate(t: TemplateDraft): Warning[] {
  const w: Warning[] = []
  const vars = [...t.body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]))
  if (!/^[a-z0-9_]+$/.test(t.name)) w.push({ severity: 'error', message: 'Name may only contain lowercase letters, numbers and underscores.' })
  if (t.body.length > 1024) w.push({ severity: 'error', message: 'Body is longer than 1024 characters.' })
  if (!t.body.trim()) w.push({ severity: 'error', message: 'Body is empty.' })
  if (/^\s*\{\{\d+\}\}|\{\{\d+\}\}\s*$/.test(t.body.trim())) w.push({ severity: 'error', message: 'A variable cannot be the first or last thing in the body.' })
  if (/\{\{\d+\}\}\s*\{\{\d+\}\}/.test(t.body)) w.push({ severity: 'error', message: 'Variables cannot be placed next to each other.' })
  const sorted = [...new Set(vars)].sort((a, b) => a - b)
  if (sorted.some((n, i) => n !== i + 1)) w.push({ severity: 'error', message: 'Variables must be numbered in order: {{1}}, {{2}}, {{3}} ...' })
  if (vars.length && (t.examples?.length ?? 0) < sorted.length) w.push({ severity: 'error', message: 'Add an example value for every variable.' })
  if (vars.length > 0 && t.body.replace(/\{\{\d+\}\}/g, '').trim().split(/\s+/).length < vars.length * 3) w.push({ severity: 'warning', message: 'Too many variables for the amount of text; Meta may reject it.' })
  if (t.header?.type === 'text' && (t.header.text?.length ?? 0) > 60) w.push({ severity: 'error', message: 'Header text is longer than 60 characters.' })
  if ((t.footer?.length ?? 0) > 60) w.push({ severity: 'error', message: 'Footer is longer than 60 characters.' })
  if ((t.buttons?.length ?? 0) > 3 && t.buttons!.every((b) => b.type === 'quick_reply')) w.push({ severity: 'error', message: 'At most 3 quick-reply buttons.' })
  if (t.buttons?.some((b) => b.text.length > 25)) w.push({ severity: 'error', message: 'Button text is longer than 25 characters.' })
  if (t.buttons?.some((b) => b.type === 'url' && /bit\.ly|tinyurl|t\.co/i.test(b.url ?? ''))) w.push({ severity: 'warning', message: 'Public link shorteners are often rejected: use your own domain.' })
  if (t.category === 'utility' && /\b(sale|discount|% ?off|offer|limited time|buy now|shop now|new arrival)\b/i.test(t.body)) w.push({ severity: 'warning', message: 'Promotional wording in a Utility template: Meta will likely re-categorise it as Marketing or reject it.' })
  if (/\b(free money|guaranteed|100% ?free|click here now)\b/i.test(t.body)) w.push({ severity: 'warning', message: 'Spam-like wording can lead to rejection.' })
  if ((t.body.match(/[A-Z]{6,}/g) ?? []).length > 1) w.push({ severity: 'warning', message: 'Avoid ALL CAPS words.' })
  if (/(.)\1{4,}/.test(t.body)) w.push({ severity: 'warning', message: 'Avoid repeated characters.' })
  return w
}
