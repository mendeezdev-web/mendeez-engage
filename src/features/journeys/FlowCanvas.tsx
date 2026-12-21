"use client"

import '@xyflow/react/dist/style.css'
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import {
  BaseEdge, Controls, EdgeLabelRenderer, getSmoothStepPath, Handle, MiniMap, Position, ReactFlow, useReactFlow,
} from '@xyflow/react'
import type { Edge, EdgeProps, Node, NodeProps, OnNodesChange } from '@xyflow/react'
import { AlertTriangle, ClipboardPaste, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { fmtNum } from '@/lib/format'
import { depths, layoutGraph, NODE_W, nodeSummary, nodeTitle, outputsOf } from './graph'
import { BLOCKS, blockMeta } from './types'
import type { BlockType, FlowGraph, FlowNode, Issue, NodeCounts } from './types'

export const DRAG_MIME = 'application/x-journey-block'

interface Ctx {
  readOnly: boolean
  dragging: boolean
  canPaste: boolean
  counts?: Record<string, NodeCounts>
  issues: Record<string, Issue[]>
  onInsert: (edgeId: string, type: BlockType) => void
  onAppend: (nodeId: string, handle: string, type: BlockType) => void
  onPasteEdge: (edgeId: string) => void
  onPasteAppend: (nodeId: string, handle: string) => void
}
const FlowCtx = createContext<Ctx | null>(null)
const useFlowCtx = () => useContext(FlowCtx)!

/* ---------- "+" menu shared by edges and open ends ---------- */

function BlockMenu({ allowExit, canPaste, dragging, over, onPick, onPaste }: {
  allowExit: boolean
  canPaste: boolean
  dragging: boolean
  over: boolean
  onPick: (t: BlockType) => void
  onPaste: () => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Add a block here"
            className={cn(
              'rounded-full bg-background text-muted-foreground transition-colors hover:text-foreground',
              dragging && 'border-dashed border-primary text-primary',
              over && 'border-primary bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground',
            )}
          />
        }
      >
        <Plus className="size-4" />
      </PopoverTrigger>
      <PopoverContent className="w-64 gap-0.5 p-1.5">
        <p className="px-2 py-1 text-xs font-medium text-muted-foreground">Add a block</p>
        {BLOCKS.filter((b) => b.type !== 'trigger' && (allowExit || b.type !== 'exit')).map((b) => (
          <Button key={b.type} variant="ghost" className="h-auto min-h-9 justify-start gap-2 px-2 py-1.5 text-left" onClick={() => { setOpen(false); onPick(b.type) }}>
            <b.icon className="size-4 text-muted-foreground" />
            <span className="flex flex-col items-start">
              <span className="text-sm">{b.label}</span>
              <span className="text-xs font-normal leading-tight text-muted-foreground">{b.description}</span>
            </span>
          </Button>
        ))}
        {canPaste && (
          <Button variant="ghost" className="mt-1 justify-start gap-2 px-2" onClick={() => { setOpen(false); onPaste() }}>
            <ClipboardPaste className="size-4 text-muted-foreground" /> Paste copied block or branch
          </Button>
        )}
      </PopoverContent>
    </Popover>
  )
}

function readDrop(e: React.DragEvent): BlockType | undefined {
  const t = e.dataTransfer.getData(DRAG_MIME)
  return (t || undefined) as BlockType | undefined
}
const isBlockDrag = (e: React.DragEvent) => e.dataTransfer.types.includes(DRAG_MIME)

/* ---------- edge with a + in the middle ---------- */

function PlusEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data }: EdgeProps) {
  const ctx = useFlowCtx()
  const [over, setOver] = useState(false)
  const long = !!(data as { long?: boolean } | undefined)?.long
  const [path, labelX, labelY] = getSmoothStepPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, borderRadius: 14, ...(long ? { centerY: sourceY + 56 } : {}) })
  const label = (data as { label?: string } | undefined)?.label
  return (
    <>
      <BaseEdge id={id} path={path} style={{ stroke: 'var(--muted-foreground)', strokeWidth: 1.5, opacity: 0.6 }} />
      <EdgeLabelRenderer>
        {label && (
          <div
            className="nodrag nopan pointer-events-none absolute rounded-md border bg-background px-1.5 py-0.5 text-xs font-medium text-muted-foreground"
            style={{ transform: `translate(-50%, -50%) translate(${sourceX}px, ${sourceY + 22}px)` }}
          >
            {label}
          </div>
        )}
        {!ctx.readOnly && (
          <div
            className="nodrag nopan absolute flex items-center justify-center"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`, pointerEvents: 'all' }}
            onDragOver={(e) => { if (isBlockDrag(e)) { e.preventDefault(); setOver(true) } }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); const t = readDrop(e); if (t) ctx.onInsert(id, t) }}
          >
            <BlockMenu allowExit={false} canPaste={ctx.canPaste} dragging={ctx.dragging} over={over} onPick={(t) => ctx.onInsert(id, t)} onPaste={() => ctx.onPasteEdge(id)} />
          </div>
        )}
      </EdgeLabelRenderer>
    </>
  )
}

/* ---------- block node ---------- */

function StubPlus({ nodeId, handle, label, left }: { nodeId: string; handle: string; label: string; left: string }) {
  const ctx = useFlowCtx()
  const [over, setOver] = useState(false)
  return (
    <div className="nodrag nopan absolute flex -translate-x-1/2 flex-col items-center" style={{ left, top: '100%' }}>
      <div className="h-5 w-px bg-muted-foreground/60" />
      {label && <span className="mb-1 rounded-md border bg-background px-1.5 py-0.5 text-xs font-medium text-muted-foreground">{label}</span>}
      <div
        onDragOver={(e) => { if (isBlockDrag(e)) { e.preventDefault(); setOver(true) } }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); const t = readDrop(e); if (t) ctx.onAppend(nodeId, handle, t) }}
      >
        <BlockMenu allowExit canPaste={ctx.canPaste} dragging={ctx.dragging} over={over} onPick={(t) => ctx.onAppend(nodeId, handle, t)} onPaste={() => ctx.onPasteAppend(nodeId, handle)} />
      </div>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="px-1 py-1.5">
      <p className="text-sm font-semibold leading-none tabular-nums">{fmtNum(value)}</p>
      <p className="mt-1 text-xs text-muted-foreground">{label}</p>
    </div>
  )
}

function BlockNode({ data, selected }: NodeProps) {
  const ctx = useFlowCtx()
  const { node, edgeHandles } = data as { node: FlowNode; edgeHandles: string[] }
  const meta = blockMeta(node.type)
  const Icon = meta.icon
  const outs = outputsOf(node)
  const issues = ctx.issues[node.id] ?? []
  const errors = issues.filter((i) => i.severity === 'error')
  const counts = ctx.counts?.[node.id]
  const title = nodeTitle(node)
  return (
    <div style={{ width: NODE_W }} className="relative">
      {node.type !== 'trigger' && <Handle type="target" position={Position.Top} className="!size-2 !border-0 !bg-muted-foreground/60" />}
      <div
        role="group"
        aria-label={`${meta.label} block: ${title}${errors.length ? `. ${errors.length} problem${errors.length === 1 ? '' : 's'}` : ''}`}
        className={cn(
          'cursor-pointer overflow-hidden rounded-lg border bg-card text-card-foreground transition-colors hover:border-muted-foreground/50',
          selected && 'border-primary ring-1 ring-primary hover:border-primary',
          errors.length > 0 && 'border-destructive hover:border-destructive',
        )}
      >
        <div className="space-y-1 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Icon className="size-3.5" aria-hidden />
              {meta.label}
            </span>
            {errors.length > 0 && (
              <span title={errors.map((e) => e.message).join('\n')} className="text-destructive">
                <AlertTriangle className="size-3.5" aria-label={`${errors.length} problem${errors.length === 1 ? '' : 's'} to fix`} />
              </span>
            )}
          </div>
          <p className="truncate text-sm font-medium">{title}</p>
          <p className="truncate text-xs text-muted-foreground">{nodeSummary(node)}</p>
        </div>
        {counts && (
          <div className="grid grid-cols-3 divide-x border-t bg-muted/50 text-center" aria-label="Live counts">
            <Stat label="Reached" value={counts.reached} />
            <Stat label="Waiting" value={counts.waiting} />
            <Stat label="Moved on" value={counts.moved} />
          </div>
        )}
      </div>
      {outs.map((o, i) => {
        const left = `${((i + 1) / (outs.length + 1)) * 100}%`
        return (
          <span key={o.id}>
            <Handle id={o.id} type="source" position={Position.Bottom} style={{ left }} className="!size-2 !border-0 !bg-muted-foreground/60" />
            {!ctx.readOnly && !edgeHandles.includes(o.id) && <StubPlus nodeId={node.id} handle={o.id} label={o.label} left={left} />}
          </span>
        )
      })}
    </div>
  )
}

/** Theme the xyflow chrome with shadcn tokens so it follows light and dark mode. */
const CANVAS_VARS = {
  '--xy-background-color': 'transparent',
  '--xy-controls-button-background-color': 'var(--card)',
  '--xy-controls-button-background-color-hover': 'var(--muted)',
  '--xy-controls-button-color': 'var(--foreground)',
  '--xy-controls-button-color-hover': 'var(--foreground)',
  '--xy-controls-button-border-color': 'var(--border)',
  '--xy-minimap-background-color': 'var(--card)',
  '--xy-attribution-background-color': 'transparent',
} as React.CSSProperties

const nodeTypes = { block: BlockNode }
const edgeTypes = { plus: PlusEdge }

/* ---------- canvas ---------- */

export interface FlowCanvasProps {
  graph: FlowGraph
  selectedId?: string
  onSelect?: (id?: string) => void
  readOnly?: boolean
  dragging?: boolean
  canPaste?: boolean
  counts?: Record<string, NodeCounts>
  issues?: Issue[]
  onInsert?: (edgeId: string, type: BlockType) => void
  onAppend?: (nodeId: string, handle: string, type: BlockType) => void
  onPasteEdge?: (edgeId: string) => void
  onPasteAppend?: (nodeId: string, handle: string) => void
  /** Show the overview map (default true). */
  minimap?: boolean
  className?: string
}

const noop = () => {}

export function FlowCanvas({
  graph, selectedId, onSelect, readOnly = false, dragging = false, canPaste = false, counts, issues = [],
  onInsert = noop, onAppend = noop, onPasteEdge = noop, onPasteAppend = noop, minimap = true, className,
}: FlowCanvasProps) {
  const { fitView } = useReactFlow()
  const positions = useMemo(() => layoutGraph(graph), [graph])
  const issueMap = useMemo(() => {
    const m: Record<string, Issue[]> = {}
    issues.forEach((i) => { if (i.nodeId) (m[i.nodeId] ??= []).push(i) })
    return m
  }, [issues])

  // Controlled flow: feed measured sizes back so nodes become visible.
  const [dims, setDims] = useState<Record<string, { width: number; height: number }>>({})
  const onNodesChange = useCallback<OnNodesChange>((changes) => {
    setDims((prev) => {
      let next = prev
      for (const c of changes) {
        if (c.type === 'dimensions' && c.dimensions) {
          const p = prev[c.id]
          if (!p || p.width !== c.dimensions.width || p.height !== c.dimensions.height) {
            if (next === prev) next = { ...prev }
            next[c.id] = c.dimensions
          }
        }
      }
      return next
    })
  }, [])

  const nodes: Node[] = useMemo(() => graph.nodes.map((n) => ({
    id: n.id, type: 'block', position: positions[n.id] ?? { x: 0, y: 0 }, selected: n.id === selectedId, measured: dims[n.id],
    draggable: false, connectable: false, deletable: false,
    data: { node: n, edgeHandles: graph.edges.filter((e) => e.source === n.id).map((e) => e.handle) },
  })), [graph, positions, selectedId, dims])

  const edges: Edge[] = useMemo(() => {
    const d = depths(graph)
    return graph.edges.map((e) => {
    const src = graph.nodes.find((n) => n.id === e.source)!
    const outs = outputsOf(src)
    const label = outs.length > 1 ? outs.find((o) => o.id === e.handle)?.label : undefined
    const long = (d.get(e.target) ?? 0) - (d.get(e.source) ?? 0) > 1
    return { id: e.id, source: e.source, target: e.target, sourceHandle: e.handle, type: 'plus', data: { label, long }, selectable: false, focusable: false }
    })
  }, [graph])

  // Fit once when the canvas first mounts with this graph shape.
  const fitSignature = graph.nodes[0]?.id + ':' + graph.nodes.length
  const [firstSig] = useState(fitSignature)
  useEffect(() => {
    const t = setTimeout(() => fitView({ padding: 0.2, minZoom: 0.5, maxZoom: 1, duration: 200 }), 60)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstSig])

  const ctx: Ctx = { readOnly, dragging, canPaste, counts, issues: issueMap, onInsert, onAppend, onPasteEdge, onPasteAppend }
  return (
    <FlowCtx.Provider value={ctx}>
      <ReactFlow
        className={cn('bg-muted/30', className)}
        style={CANVAS_VARS}
        aria-label="Journey flow"
        attributionPosition="top-right"
        nodes={nodes}
        onNodesChange={onNodesChange}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable
        minZoom={0.15}
        maxZoom={1.6}
        fitView
        fitViewOptions={{ padding: 0.2, minZoom: 0.5, maxZoom: 1 }}
        onNodeClick={(_, n) => onSelect?.(n.id)}
        onPaneClick={() => onSelect?.(undefined)}
        zoomOnDoubleClick={false}
      >
        <Controls
          showInteractive={false}
          position="bottom-left"
          className="overflow-hidden rounded-md border bg-card [&_.react-flow__controls-button]:size-9 [&_.react-flow__controls-button]:border-border [&_.react-flow__controls-button_svg]:size-4 [&_.react-flow__controls-button_svg]:max-h-4 [&_.react-flow__controls-button_svg]:max-w-4"
          style={{ boxShadow: 'none' }}
        />
        {minimap && (
          <MiniMap
            pannable
            zoomable
            ariaLabel="Flow overview"
            position="bottom-right"
            className="hidden overflow-hidden rounded-md border sm:block"
            style={{ width: 144, height: 96, boxShadow: 'none', backgroundColor: 'var(--card)' }}
            nodeColor="var(--muted-foreground)"
            nodeStrokeWidth={0}
            nodeBorderRadius={2}
            maskColor="color-mix(in oklab, var(--muted-foreground) 14%, transparent)"
          />
        )}
      </ReactFlow>
    </FlowCtx.Provider>
  )
}
