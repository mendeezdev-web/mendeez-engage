// localStorage-backed bits of the template library. Call only from effects / event handlers.
import type { Template } from '@/data/types'
import { starterTemplates } from './data'

const K = { user: 'engage:user-templates', over: 'engage:tpl-overrides', folders: 'engage:tpl-folders' }

function read<T>(key: string, fallback: T): T {
  try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : fallback } catch { return fallback }
}
function write(key: string, v: unknown) {
  try { localStorage.setItem(key, JSON.stringify(v)) } catch { /* quota */ }
}

export const readUserTemplates = () => read<Template[]>(K.user, [])
export function upsertUserTemplate(t: Template) {
  const list = readUserTemplates()
  const i = list.findIndex((x) => x.id === t.id)
  if (i >= 0) list[i] = { ...list[i], ...t, folder: list[i].folder }
  else list.push(t)
  write(K.user, list)
}

export interface Overrides { deleted: string[]; folder: Record<string, string>; names: Record<string, string> }
export const readOverrides = () => read<Overrides>(K.over, { deleted: [], folder: {}, names: {} })
export const writeOverrides = (o: Overrides) => write(K.over, o)
export const readFolders = (base: string[]) => Array.from(new Set([...base, ...read<string[]>(K.folders, [])]))
export const writeCustomFolders = (f: string[]) => write(K.folders, f)

export function readWaState(id: string): { status?: Template['status'] | 'draft'; rejectionReason?: string } | null {
  try { const raw = localStorage.getItem(`engage:wa:${id}`); return raw ? JSON.parse(raw) : null } catch { return null }
}
export function writeUserTemplatesRaw(list: Template[]) { write(K.user, list) }

/** True for a brand-new design (id starts with "new"), a starter template, or a saved template that was not deleted. */
export function isKnownTemplate(id: string): boolean {
  if (id.startsWith('new')) return true
  if (readOverrides().deleted.includes(id)) return false
  return starterTemplates.some((t) => t.id === id) || readUserTemplates().some((t) => t.id === id)
}
