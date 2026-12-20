"use client"

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ReactFlowProvider } from '@xyflow/react'
import {
  AlertTriangle, CheckCircle2, ClipboardPaste, Copy, GitFork, Pause, Play, Redo2, Undo2,
} from 'lucide-react'
import { toast } from 'sonner'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Separator } from '@/components/ui/separator'
import { fmtNum } from '@/data/mock'
import { CodOmsTable } from './CodOms'
import { BlockSettings } from './BlockSettings'
import { DRAG_MIME, FlowCanvas } from './FlowCanvas'
import {
  appendAfter, computeCounts, copyBlock, copyBranch, deleteNode, insertOnEdge, isBranching, outputsOf, pasteClip, setConfig, validateGraph,
} from './graph'
import { publishJourney, saveJourneyFlow, toggleJourneyPause, useJourneyRecord } from './store'
import { BLOCKS } from './types'
import type { BlockType, Cfg, FlowGraph } from './types'
import type { Clip } from './graph'
import { cn } from '@/lib/utils'

interface Hist { past: FlowGraph[]; present: FlowGraph; future: FlowGraph[]; key: string }

function EditorInner({ journeyId, heightClass, onPublished }: { journeyId: string; heightClass: string; onPublished?: () => void }) {
  const rec = useJourneyRecord(journeyId)!
  const [hist, setHist] = useState<Hist>(() => ({ past: [], present: rec.draftFlow ?? rec.flow, future: [], key: '' }))
  const [savedGraph, setSavedGraph] = useState<FlowGraph>(hist.present)
  const [selectedId, setSelectedId] = useState<string>()
  const [clip, setClip] = useState<Clip>()
  const [dragging, setDragging] = useState(false)
  const [dialog, setDialog] = useState<'check' | 'publish' | 'oms' | null>(null)
  const graph = hist.present

  const commit = useCallback((next: FlowGraph, key = '') => {
    setHist((h) => (key && h.key === key ? { ...h, present: next } : { past: [...h.past.slice(-49), h.present], present: next, future: [], key }))
  }, [])
  const undo = useCallback(() => setHist((h) => (h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future], key: '' } : h)), [])
  const redo = useCallback(() => setHist((h) => (h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1), key: '' } : h)), [])

  const selected = graph.nodes.find((n) => n.id === selectedId)
  const issues = useMemo(() => validateGraph(graph), [graph])
  const errors = issues.filter((i) => i.severity === 'error')
  const warnings = issues.filter((i) => i.severity === 'warning')
  const dirty = graph !== savedGraph
  const isLive = rec.status !== 'draft'

  const liveIds = useMemo(() => new Set(rec.flow.nodes.map((n) => n.id)), [rec.flow])
  const counts = useMemo(() => {
    if (!isLive) return undefined
    const all = computeCounts(graph, rec.entered, rec.converted, rec.ctr, rec.id)
    return Object.fromEntries(Object.entries(all).filter(([id]) => liveIds.has(id)))
  }, [isLive, graph, rec.entered, rec.converted, rec.ctr, rec.id, liveIds])

  /* ----- graph operations ----- */
  const run = (res: { graph: FlowGraph; id: string } | { error: string }) => {
    if ('error' in res) { toast.error(res.error); return }
    commit(res.graph)
    setSelectedId(res.id)
  }
  const onInsert = (edgeId: string, t: BlockType) => run(insertOnEdge(graph, edgeId, t))
  const onAppend = (nodeId: string, handle: string, t: BlockType) => run(appendAfter(graph, nodeId, handle, t))
  const onPasteEdge = (edgeId: string) => { if (clip) run(pasteClip(graph, clip, { edgeId })) }
  const onPasteAppend = (nodeId: string, handle: string) => { if (clip) run(pasteClip(graph, clip, { nodeId, handle })) }

  const addFromPalette = (t: BlockType) => {
    const base = selected ?? graph.nodes.find((n) => n.type === 'trigger')
    if (!base) return
    const outs = outputsOf(base)
    const withEdge = outs.find((o) => graph.edges.some((e) => e.source === base.id && e.handle === o.id))
    if (withEdge) { run(insertOnEdge(graph, graph.edges.find((e) => e.source === base.id && e.handle === withEdge.id)!.id, t)); return }
    if (outs[0]) { run(appendAfter(graph, base.id, outs[0].id, t)); return }
    toast.info('Select a block that has a next step, or drag the block onto a + on the canvas.')
  }

  const doDelete = () => {
    if (!selected || selected.type === 'trigger') return
    const next = deleteNode(graph, selected.id)
    const removed = graph.nodes.length - next.nodes.length
    commit(next)
    setSelectedId(undefined)
    toast.success(removed > 1 ? `Block deleted, plus ${removed - 1} other block${removed > 2 ? 's' : ''} that only it led to` : 'Block deleted')
  }
  const doCopy = (kind: 'block' | 'branch') => {
    if (!selected) return
    const c = kind === 'block' ? copyBlock(graph, selected.id) : copyBranch(graph, selected.id)
    if (!c) { toast.error(kind === 'branch' ? 'Select a Condition, A/B split or Wait for event block to copy its branch.' : 'The trigger cannot be copied.'); return }
    setClip(c)
    toast.success(kind === 'block' ? 'Block copied. Paste it with + or the Paste button.' : `Branch copied (${c.nodes.length} blocks).`)
  }
  const doPaste = () => {
    if (!clip) return
    if (!selected) { toast.info('Select the block to paste after, or use the + on a connection.'); return }
    const outs = outputsOf(selected)
    const h = outs.find((o) => graph.edges.some((e) => e.source === selected.id && e.handle === o.id)) ?? outs[0]
    if (!h) { toast.info('Exit blocks have no next step. Paste on a connection instead.'); return }
    run(pasteClip(graph, clip, { nodeId: selected.id, handle: h.id }))
  }

  /* ----- keyboard shortcuts ----- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (dialog !== null) return
      if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable || el.closest('[role=dialog],[role=listbox],[role=menu],button'))) return
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo() }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo() }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) { e.preventDefault(); doDelete() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, graph, undo, redo, dialog])

  /* ----- saving ----- */
  const save = () => {
    saveJourneyFlow(rec.id, graph)
    setSavedGraph(graph)
    toast.success(isLive ? 'Saved as draft. Changes go live only when you publish.' : 'Draft saved')
  }
  const confirmPublish = () => {
    publishJourney(rec.id, graph)
    setSavedGraph(graph)
    setDialog(null)
    toast.success(isLive ? 'Changes published. Customers already inside keep their place.' : 'Journey published and live')
    onPublished?.()
  }
  const togglePause = () => {
    toast.success(toggleJourneyPause(rec.id) === 'paused' ? 'Journey paused. No new customers enter; those inside wait.' : 'Journey resumed')
  }

  const stateBadge = rec.status === 'draft'
    ? <Badge variant="outline">Draft</Badge>
    : rec.status === 'paused' ? <Badge variant="outline">Paused</Badge> : <Badge>Live</Badge>

  return (
    <div className="space-y-3">
      {isLive && (
        <Alert>
          <AlertDescription>
            You are editing a live journey. Changes are saved as a draft and only take effect when you publish. Customers already inside are not affected and keep their place.
          </AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {stateBadge}
        {(rec.unpublishedChanges || (isLive && dirty)) && <Badge variant="secondary">Unpublished changes</Badge>}
        {rec.aiPrompt && <Badge variant="secondary" title={rec.aiPrompt}>Assistant draft</Badge>}
        {dirty && <span className="text-xs text-muted-foreground">Unsaved edits</span>}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Button variant="outline" size="icon" aria-label="Undo" disabled={!hist.past.length} onClick={undo}><Undo2 className="size-4" /></Button>
          <Button variant="outline" size="icon" aria-label="Redo" disabled={!hist.future.length} onClick={redo}><Redo2 className="size-4" /></Button>
          <Separator orientation="vertical" className="mx-1 h-5" />
          <Button variant="outline" disabled={!selected || selected.type === 'trigger'} onClick={() => doCopy('block')}><Copy className="size-4" /> Copy block</Button>
          <Button variant="outline" disabled={!selected || !isBranching(selected)} onClick={() => doCopy('branch')}><GitFork className="size-4" /> Copy branch</Button>
          <Button variant="outline" disabled={!clip} onClick={doPaste}><ClipboardPaste className="size-4" /> Paste</Button>
          <Separator orientation="vertical" className="mx-1 h-5" />
          {rec.templateId === 'cod' && <Button variant="outline" onClick={() => setDialog('oms')}>OMS tags</Button>}
          <Button variant="outline" onClick={() => setDialog('check')}>
            {errors.length ? <AlertTriangle className="size-4 text-destructive" /> : <CheckCircle2 className="size-4" />}
            Check{errors.length ? <> (<span className="tabular-nums">{errors.length}</span>)</> : ''}
          </Button>
          {isLive && <Button variant="outline" onClick={togglePause}>{rec.status === 'paused' ? <><Play className="size-4" /> Resume</> : <><Pause className="size-4" /> Pause</>}</Button>}
          <Button variant="outline" onClick={save}>Save draft</Button>
          <Button onClick={() => setDialog('publish')}>{isLive ? 'Publish changes' : 'Publish'}</Button>
        </div>
      </div>

      <div className={cn('flex overflow-hidden rounded-lg border bg-card', heightClass)}>
        <aside aria-label="Block palette" className="hidden w-52 shrink-0 flex-col gap-1.5 overflow-y-auto border-r p-2.5 md:flex">
          <p className="px-1 text-xs font-medium text-muted-foreground">Blocks</p>
          <p className="px-1 pb-1 text-xs text-muted-foreground">Drag onto a + between blocks, or click to add after the selected block.</p>
          {BLOCKS.map((b) => {
            const disabled = b.type === 'trigger'
            return (
              <div
                key={b.type}
                draggable={!disabled}
                onDragStart={(e) => { e.dataTransfer.setData(DRAG_MIME, b.type); e.dataTransfer.effectAllowed = 'copy'; setDragging(true) }}
                onDragEnd={() => setDragging(false)}
              >
                <Button
                  variant="outline"
                  disabled={disabled}
                  title={disabled ? 'A journey has exactly one trigger' : b.description}
                  className="h-auto min-h-9 w-full cursor-grab justify-start gap-2 px-2 py-2 active:cursor-grabbing"
                  onClick={() => addFromPalette(b.type)}
                >
                  <b.icon className="size-4 text-muted-foreground" />
                  <span className="text-sm">{b.label}</span>
                </Button>
              </div>
            )
          })}
        </aside>
        <div className="relative min-w-0 flex-1">
          <div className="absolute inset-0">
          <FlowCanvas
            className="h-full w-full"
            graph={graph}
            selectedId={selectedId}
            onSelect={setSelectedId}
            dragging={dragging}
            canPaste={!!clip}
            counts={counts}
            issues={issues}
            onInsert={onInsert}
            onAppend={onAppend}
            onPasteEdge={onPasteEdge}
            onPasteAppend={onPasteAppend}
          />
          </div>
        </div>
        <aside aria-label="Block settings" className="hidden w-80 shrink-0 border-l lg:block">
          {selected ? (
            <BlockSettings
              node={selected}
              issues={issues.filter((i) => i.nodeId === selected.id)}
              onChange={(patch: Cfg) => commit(setConfig(graph, selected.id, patch), `cfg:${selected.id}`)}
              onClose={() => setSelectedId(undefined)}
              onDelete={doDelete}
              onCopyBlock={() => doCopy('block')}
              onCopyBranch={() => doCopy('branch')}
            />
          ) : (
            <div className="space-y-3 p-4 text-sm">
              <p className="font-medium">Block settings</p>
              <p className="text-muted-foreground">Click a block on the canvas to edit it. A Send block lets you pick the channel and a template, or write the content.</p>
              <Separator />
              <p className="font-medium">Journey check</p>
              {errors.length === 0
                ? <p className="flex items-center gap-1.5 text-muted-foreground"><CheckCircle2 className="size-4" aria-hidden /> All blocks have their settings.</p>
                : <p className="flex items-center gap-1.5 text-destructive"><AlertTriangle className="size-4" aria-hidden /> <span className="tabular-nums">{errors.length}</span> block{errors.length === 1 ? '' : 's'} need attention.</p>}
              {isLive && counts && (
                <>
                  <Separator />
                  <p className="font-medium">Live now</p>
                  <p className="text-muted-foreground">{fmtNum(Object.values(counts).reduce((a, c) => a + c.waiting, 0))} customers are waiting inside blocks.</p>
                </>
              )}
            </div>
          )}
        </aside>
      </div>

      <Dialog open={dialog === 'check' || dialog === 'publish'} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{dialog === 'publish' ? (isLive ? 'Publish changes' : 'Publish journey') : 'Check before publishing'}</DialogTitle>
            <DialogDescription>
              {errors.length ? `${errors.length} block${errors.length === 1 ? ' has' : 's have'} missing settings or content. Fix them to publish.` : 'Every block has its settings and content.'}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-72 space-y-2 overflow-y-auto">
            {issues.length === 0 && <p className="flex items-center gap-2 text-sm"><CheckCircle2 className="size-4" /> No problems found.</p>}
            {[...errors, ...warnings].map((i, idx) => (
              <Button key={idx} variant="outline" onClick={() => { setSelectedId(i.nodeId); setDialog(null) }} className="h-auto w-full justify-start gap-2 whitespace-normal p-2 text-left font-normal">
                <AlertTriangle className={cn('mt-0.5 size-4 shrink-0', i.severity === 'error' ? 'text-destructive' : 'text-warning')} aria-hidden />
                <span>{i.message}</span>
              </Button>
            ))}
          </div>
          {dialog === 'publish' && errors.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {isLive
                ? `${fmtNum(rec.entered)} customers have entered so far. Those already inside continue from the block they are on; new and changed blocks apply when they reach them.`
                : 'The journey goes live and customers start entering according to the entry settings.'}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)}>{dialog === 'publish' ? 'Cancel' : 'Close'}</Button>
            {dialog === 'publish' && <Button disabled={errors.length > 0} onClick={confirmPublish}>{isLive ? 'Publish changes' : 'Publish'}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === 'oms'} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>What each answer does in the OMS</DialogTitle>
            <DialogDescription>The customer&apos;s answer is written back to the order in the OMS as a tag and a time-stamped note.</DialogDescription>
          </DialogHeader>
          <CodOmsTable />
        </DialogContent>
      </Dialog>
    </div>
  )
}

export function JourneyEditor({ journeyId, heightClass = 'h-[calc(100vh-17rem)] min-h-[560px]', onPublished }: { journeyId: string; heightClass?: string; onPublished?: () => void }) {
  return (
    <ReactFlowProvider>
      <EditorInner journeyId={journeyId} heightClass={heightClass} onPublished={onPublished} />
    </ReactFlowProvider>
  )
}
