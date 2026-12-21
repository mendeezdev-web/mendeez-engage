"use client"

import { useRef } from 'react'
import { AlertTriangle, Blocks, CheckCircle2, Code2, Heading1, ImageIcon, LayoutGrid, Menu, Minus, MousePointerClick, MoveVertical, Palette, ShoppingBag, Share2, Star, Table2, Text, Ticket, Timer, Trash2, Upload, Video, XCircle } from 'lucide-react'
import { EmptyState } from '@/components/app/empty-state'
import { Tile } from '@/components/app/tile'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PanelHeading } from '../chrome'
import { ConnectShopify } from '../chrome'
import { imageLibrary, productImages } from '../data'
import type { Issue } from './audit'
import { PaletteBlock, PaletteLayout } from './Canvas'
import { useEditorEnv } from './context'
import { BLOCK_META, LAYOUTS, type BlockType, type P, type Row } from './model'
import { BodySettings } from './SettingsPanel'

const ICONS: Record<BlockType, React.ReactNode> = {
  heading: <Heading1 />, paragraph: <Text />, button: <MousePointerClick />, image: <ImageIcon />, products: <ShoppingBag />, video: <Video />, social: <Share2 />,
  divider: <Minus />, timer: <Timer />, menu: <Menu />, table: <Table2 />, feedback: <Star />, html: <Code2 />, spacer: <MoveVertical />, coupon: <Ticket />,
}

export interface SavedBlock { id: string; name: string; row: Row }

export function SidePanel({ tab, onTab, body, onBody, savedBlocks, onInsertSaved, onDeleteSaved, issues, onPickImage, onSelectIssue }: {
  tab: string; onTab: (t: string) => void
  body: P; onBody: (patch: P) => void
  savedBlocks: SavedBlock[]; onInsertSaved: (b: SavedBlock) => void; onDeleteSaved: (id: string) => void
  issues: Issue[]; onPickImage: (url: string) => void; onSelectIssue: (i: Issue) => void
}) {
  const env = useEditorEnv()
  const file = useRef<HTMLInputElement>(null)
  const imgGrid = (items: { id: string; name: string; url: string }[]) => (
    <div className="grid grid-cols-2 gap-2">
      {items.map((i) => (
        <Tile key={i.id} onClick={() => onPickImage(i.url)} className="overflow-hidden p-0" title={`Use ${i.name} in the selected image, or add it as a new image`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={i.url} alt={i.name} className="aspect-square w-full object-cover" />
          <span className="block truncate px-2 py-1.5 text-xs text-muted-foreground">{i.name}</span>
        </Tile>
      ))}
    </div>
  )
  const tabs = [
    { v: 'content', label: 'Content', icon: <LayoutGrid /> }, { v: 'blocks', label: 'Blocks', icon: <Blocks /> }, { v: 'body', label: 'Body', icon: <Palette /> },
    { v: 'images', label: 'Images', icon: <ImageIcon /> }, { v: 'uploads', label: 'Uploads', icon: <Upload /> }, { v: 'audit', label: 'Audit', icon: <AlertTriangle /> },
  ]
  return (
    <Tabs value={tab} onValueChange={(v) => v && onTab(v)} className="h-full min-h-0 gap-0">
      <TabsList className="grid h-auto w-full shrink-0 grid-cols-3 gap-0.5 rounded-none border-b p-1.5 group-data-horizontal/tabs:h-auto">
        {tabs.map((t) => (
          <TabsTrigger key={t.v} value={t.v} className="h-8 gap-1.5 px-1.5 text-xs">
            {t.icon}{t.label}
            {t.v === 'audit' && issues.length > 0 && <Badge variant="destructive" className="h-4 min-w-4 px-1 text-xs tabular-nums" aria-label={`${issues.length} issues`}>{issues.length}</Badge>}
          </TabsTrigger>
        ))}
      </TabsList>
      <ScrollArea className="min-h-0 flex-1">
        <div className="p-3">
          <TabsContent value="content" className="space-y-4">
            <div>
              <PanelHeading>Row layouts</PanelHeading>
              <div className="grid grid-cols-4 gap-2">{LAYOUTS.map((l) => <PaletteLayout key={l.id} layout={l.id} />)}</div>
            </div>
            <div>
              <PanelHeading>Blocks</PanelHeading>
              <div className="grid grid-cols-3 gap-1.5">{BLOCK_META.map((m) => <PaletteBlock key={m.type} type={m.type} label={m.label} desc={m.desc} icon={ICONS[m.type]} />)}</div>
            </div>
            <p className="border-t pt-3 text-xs text-muted-foreground">Drag onto the canvas, or click to add at the bottom. Use the + between rows to add a row.</p>
          </TabsContent>
          <TabsContent value="blocks">
            <p className="mb-3 text-xs text-muted-foreground">Saved sections, like your standard header and footer. Save a row from its toolbar or a block from its settings.</p>
            <ul className="divide-y">
              {savedBlocks.map((b) => (
                <li key={b.id} className="flex items-center gap-2 py-2">
                  <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{b.name}</div><div className="text-xs text-muted-foreground tabular-nums">{b.row.columns.length} column{b.row.columns.length > 1 ? 's' : ''}, {b.row.columns.reduce((n, c) => n + c.blocks.length, 0)} blocks</div></div>
                  <Button type="button" size="sm" variant="outline" onClick={() => onInsertSaved(b)}>Insert</Button>
                  <Button type="button" size="icon-sm" variant="ghost" aria-label={`Delete saved block ${b.name}`} onClick={() => onDeleteSaved(b.id)}><Trash2 /></Button>
                </li>
              ))}
            </ul>
            {!savedBlocks.length && <EmptyState icon={Blocks} title="No saved blocks yet" description="Open a row's toolbar and choose Save row as reusable block." className="py-8" />}
          </TabsContent>
          <TabsContent value="body"><BodySettings body={body} onChange={onBody} /></TabsContent>
          <TabsContent value="images" className="space-y-4">
            <div><PanelHeading>Shared library</PanelHeading>{imgGrid(imageLibrary)}</div>
            <div><PanelHeading>Shopify product images</PanelHeading>{productImages.length ? imgGrid(productImages) : <ConnectShopify className="py-4" />}</div>
          </TabsContent>
          <TabsContent value="uploads" className="space-y-3">
            <input ref={file} type="file" accept="image/*" multiple aria-label="Choose images to upload" className="hidden" onChange={(e) => { Array.from(e.target.files ?? []).forEach(env.addUpload); e.target.value = '' }} />
            <Button type="button" variant="outline" className="w-full" onClick={() => file.current?.click()}><Upload /> Upload images</Button>
            {env.uploads.length ? imgGrid(env.uploads) : <EmptyState icon={Upload} title="No uploads yet" description="Images you upload appear here and in the image picker." className="py-8" />}
          </TabsContent>
          <TabsContent value="audit" className="space-y-2">
            {issues.length === 0 ? (
              <EmptyState icon={CheckCircle2} title="No issues found" description="Links, alt text, personalisation, unsubscribe and size all look good." className="py-8" />
            ) : (
              issues.map((i) => (
                <Tile key={i.id} onClick={() => onSelectIssue(i)} className="flex gap-2 p-2.5">
                  {i.severity === 'error' ? <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-label="Error" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-label="Warning" />}
                  <span><span className="block text-sm font-medium">{i.title}</span><span className="block text-xs text-muted-foreground">{i.detail}</span></span>
                </Tile>
              ))
            )}
          </TabsContent>
        </div>
      </ScrollArea>
    </Tabs>
  )
}
