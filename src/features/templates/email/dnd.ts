import { closestCenter, pointerWithin, type CollisionDetection } from '@dnd-kit/core'
import { arrayMove } from '@dnd-kit/sortable'
import { uid } from '../merge'
import { findBlock, findColumn, insertBlock, newBlock, newRow, removeBlock, type Block, type BlockType, type EmailDoc, type Row } from './model'

export type ActiveData =
  | { kind: 'new-block'; type: BlockType }
  | { kind: 'new-row'; layout: string }
  | { kind: 'row'; id: string }
  | { kind: 'block'; id: string }
export type OverData =
  | { kind: 'slot'; index: number }
  | { kind: 'row'; id: string }
  | { kind: 'column'; columnId: string }
  | { kind: 'block'; id: string; columnId: string }
  | { kind: 'canvas' }

const ALLOWED: Record<string, string[]> = {
  row: ['row', 'slot'],
  'new-row': ['slot', 'row', 'canvas'],
  'new-block': ['block', 'column', 'slot', 'canvas'],
  block: ['block', 'column', 'slot', 'canvas'],
}
const RANK: Record<string, Record<string, number>> = {
  row: { row: 0, slot: 1 },
  'new-row': { slot: 0, row: 1, canvas: 2 },
  'new-block': { block: 0, slot: 1, column: 2, canvas: 3 },
  block: { block: 0, slot: 1, column: 2, canvas: 3 },
}

export const collision: CollisionDetection = (args) => {
  const kind = (args.active.data.current as ActiveData | undefined)?.kind ?? 'new-block'
  const containers = args.droppableContainers.filter((c) => ALLOWED[kind].includes((c.data.current as OverData | undefined)?.kind ?? ''))
  const a = { ...args, droppableContainers: containers }
  const hits = pointerWithin(a)
  if (hits.length) {
    const rank = (id: unknown) => RANK[kind][(containers.find((c) => c.id === id)?.data.current as OverData).kind] ?? 9
    return [...hits].sort((x, y) => rank(x.id) - rank(y.id))
  }
  return closestCenter(a)
}

const insertRowAt = (doc: EmailDoc, row: Row, index: number): EmailDoc => ({ ...doc, rows: [...doc.rows.slice(0, index), row, ...doc.rows.slice(index)] })

/** Pure drop handler. `after` = pointer is in the lower half of the target. Returns the new doc and the id to select. */
export function applyDrop(doc: EmailDoc, a: ActiveData, o: OverData, after: boolean): { doc: EmailDoc; select?: { kind: 'row' | 'block'; id: string } } | null {
  const placeBlock = (d: EmailDoc, blk: Block): { doc: EmailDoc; select?: { kind: 'row' | 'block'; id: string } } | null => {
    const sel = { kind: 'block' as const, id: blk.id }
    switch (o.kind) {
      case 'slot': return { doc: insertRowAt(d, newRow('1', () => uid('r'), [blk]), o.index), select: sel }
      case 'canvas': return { doc: insertRowAt(d, newRow('1', () => uid('r'), [blk]), d.rows.length), select: sel }
      case 'column': return { doc: insertBlock(d, o.columnId, blk), select: sel }
      case 'block': {
        const col = findColumn(d, o.columnId)
        if (!col) return null
        const i = col.column.blocks.findIndex((b) => b.id === o.id)
        return { doc: insertBlock(d, o.columnId, blk, i + (after ? 1 : 0)), select: sel }
      }
      default: return null
    }
  }
  if (a.kind === 'new-block') return placeBlock(doc, newBlock(a.type))
  if (a.kind === 'block') {
    const found = findBlock(doc, a.id)
    if (!found) return null
    if (o.kind === 'block' && o.id === a.id) return null
    return placeBlock(removeBlock(doc, a.id), found.block)
  }
  if (a.kind === 'new-row') {
    const row = newRow(a.layout)
    const sel = { kind: 'row' as const, id: row.id }
    switch (o.kind) {
      case 'slot': return { doc: insertRowAt(doc, row, o.index), select: sel }
      case 'canvas': return { doc: insertRowAt(doc, row, doc.rows.length), select: sel }
      case 'row': return { doc: insertRowAt(doc, row, doc.rows.findIndex((r) => r.id === o.id) + (after ? 1 : 0)), select: sel }
      default: return null
    }
  }
  // moving an existing row
  const from = doc.rows.findIndex((r) => r.id === a.id)
  if (from < 0) return null
  if (o.kind === 'row') {
    const to = doc.rows.findIndex((r) => r.id === o.id)
    return to < 0 || to === from ? null : { doc: { ...doc, rows: arrayMove(doc.rows, from, to) } }
  }
  if (o.kind === 'slot') {
    const to = o.index > from ? o.index - 1 : o.index
    return to === from ? null : { doc: { ...doc, rows: arrayMove(doc.rows, from, to) } }
  }
  return null
}

