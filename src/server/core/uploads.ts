// CSV / Excel upload: map columns to profile fields, validate rows, classify new / updated / duplicate / error, import.
// The dashboard parses the file in the browser and posts rows as JSON; this module does the data work.
import { normalizeEmail, normalizePkPhone } from '../lib/phone'
import type { Db } from '../db/rest'
import { resolveCustomer } from './identity'
import { recordConsent, type ConsentStatus } from './consent'
import type { Channel } from '../types'

export type ProfileField = 'name' | 'phone' | 'email' | 'city' | 'gender' | 'language' | 'birthday' | 'signup_at' | 'shopify_id' | `custom.${string}`
/** Column header -> profile field. A `custom.xyz` target creates a new custom field from the column. */
export type Mapping = Record<string, ProfileField | 'ignore'>

export interface ParsedRow {
  line: number
  profile: { name?: string; phone?: string | null; email?: string | null; city?: string; gender?: 'male' | 'female' | 'other'; language?: 'English' | 'Urdu'; birthday?: string; shopifyId?: string; custom: Record<string, string> }
}
export interface RowError { line: number; error: string; row: Record<string, string> }

const GENDER: Record<string, 'male' | 'female' | 'other'> = { m: 'male', male: 'male', f: 'female', female: 'female', o: 'other', other: 'other' }

export function parseRows(rows: Array<Record<string, string>>, mapping: Mapping): { ok: ParsedRow[]; errors: RowError[] } {
  const ok: ParsedRow[] = []
  const errors: RowError[] = []
  rows.forEach((row, i) => {
    const line = i + 2 // header is line 1
    const profile: ParsedRow['profile'] = { custom: {} }
    const problems: string[] = []
    for (const [col, target] of Object.entries(mapping)) {
      const v = (row[col] ?? '').toString().trim()
      if (!v || target === 'ignore') continue
      if (target === 'phone') { const p = normalizePkPhone(v); if (!p) problems.push(`invalid phone number "${v}"`); else profile.phone = p }
      else if (target === 'email') { const e = normalizeEmail(v); if (!e) problems.push(`invalid email "${v}"`); else profile.email = e }
      else if (target === 'gender') { const g = GENDER[v.toLowerCase()]; if (!g) problems.push(`unknown gender "${v}"`); else profile.gender = g }
      else if (target === 'language') profile.language = /urdu|ur/i.test(v) ? 'Urdu' : 'English'
      else if (target === 'birthday' || target === 'signup_at') {
        const d = new Date(v)
        if (Number.isNaN(d.getTime())) problems.push(`invalid date "${v}"`)
        else if (target === 'birthday') profile.birthday = d.toISOString().slice(0, 10)
      }
      else if (target === 'shopify_id') profile.shopifyId = v
      else if (target.startsWith('custom.')) profile.custom[target.slice(7)] = v
      else if (target === 'name' || target === 'city') profile[target] = v
    }
    if (!profile.phone && !profile.email && !profile.shopifyId) problems.push('row needs a valid phone number or email')
    if (problems.length) errors.push({ line, error: problems.join('; '), row })
    else ok.push({ line, profile })
  })
  return { ok, errors }
}

/** Detects the same person appearing twice in one file (same phone or same email). */
export function findDuplicates(rows: ParsedRow[]): { unique: ParsedRow[]; duplicates: ParsedRow[] } {
  const seen = new Set<string>()
  const unique: ParsedRow[] = []
  const duplicates: ParsedRow[] = []
  for (const r of rows) {
    const keys = [r.profile.phone && `p:${r.profile.phone}`, r.profile.email && `e:${r.profile.email}`].filter(Boolean) as string[]
    if (keys.some((k) => seen.has(k))) duplicates.push(r)
    else { keys.forEach((k) => seen.add(k)); unique.push(r) }
  }
  return { unique, duplicates }
}

export const errorRowsCsv = (errors: RowError[]): string => {
  if (!errors.length) return ''
  const cols = Object.keys(errors[0]!.row)
  const esc = (s: string) => `"${String(s).replace(/"/g, '""')}"`
  return [['line', 'error', ...cols].map(esc).join(','), ...errors.map((e) => [String(e.line), e.error, ...cols.map((c) => e.row[c] ?? '')].map(esc).join(','))].join('\n')
}

export interface ImportSummary { new: number; updated: number; skipped: number; duplicates: number; errors: number }

/** Dry run: classify against existing customers without writing anything ("Show a summary before importing"). */
export async function previewUpload(db: Db, rows: Array<Record<string, string>>, mapping: Mapping): Promise<{ summary: ImportSummary; errors: RowError[]; errorCsv: string }> {
  const { ok, errors } = parseRows(rows, mapping)
  const { unique, duplicates } = findDuplicates(ok)
  let isNew = 0
  let existing = 0
  for (const r of unique) {
    const found = await resolveCustomer(db, { phone: r.profile.phone, email: r.profile.email, shopifyId: r.profile.shopifyId, source: 'csv_upload' }, { create: false })
    found ? existing++ : isNew++
  }
  return { summary: { new: isNew, updated: existing, skipped: 0, duplicates: duplicates.length, errors: errors.length }, errors, errorCsv: errorRowsCsv(errors) }
}

export async function runImport(db: Db, rows: Array<Record<string, string>>, mapping: Mapping, opts: { existing: 'update' | 'skip'; consent: Partial<Record<Channel, ConsentStatus>>; source: string }): Promise<{ summary: ImportSummary; errors: RowError[]; errorCsv: string }> {
  const { ok, errors } = parseRows(rows, mapping)
  const { unique, duplicates } = findDuplicates(ok)
  const summary: ImportSummary = { new: 0, updated: 0, skipped: 0, duplicates: duplicates.length, errors: errors.length }
  for (const r of unique) {
    try {
      const probe = await resolveCustomer(db, { phone: r.profile.phone, email: r.profile.email, shopifyId: r.profile.shopifyId, source: 'csv_upload' }, { create: false })
      if (probe && opts.existing === 'skip') { summary.skipped++; continue }
      const res = await resolveCustomer(db, { ...r.profile, source: 'csv_upload' })
      if (!res) { errors.push({ line: r.line, error: 'could not match or create a profile', row: {} }); summary.errors++; continue }
      res.created ? summary.new++ : summary.updated++
      for (const [ch, status] of Object.entries(opts.consent) as Array<[Channel, ConsentStatus]>) {
        if (status === 'opted_in' || status === 'opted_out') await recordConsent(db, res.customer.id, ch, status, opts.source) // uploads never reverse an opt-out
      }
    } catch (e) {
      errors.push({ line: r.line, error: e instanceof Error ? e.message : 'import failed', row: {} })
      summary.errors++
    }
  }
  return { summary, errors, errorCsv: errorRowsCsv(errors) }
}
