"use client"

import { useState } from 'react'
import Link from 'next/link'
import { Check, Plus, Search } from 'lucide-react'
import { EmptyState } from '@/components/app/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tile } from '@/components/app/tile'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { StatusBadge } from '@/components/app/status-badge'
import type { Channel, Template } from '@/data/types'
import { cn } from '@/lib/utils'
import { useCampaignOptions } from '../api'
import { templateVars } from '../data'
import { urduProps } from '../kit'
import { TemplatePreviewBody } from '../previews'

export default function TemplatePicker({ channel, selectedId, onSelect, createHref, onCreate, createLabel = 'Create new', error, title = 'Saved templates' }: {
  channel: Channel
  selectedId: string
  onSelect: (t: Template) => void
  createHref?: string
  onCreate?: () => void
  createLabel?: string
  error?: string
  title?: string
}) {
  const [query, setQuery] = useState('')
  const [previewId, setPreviewId] = useState<string>('')
  const all = useCampaignOptions().templatesFor(channel)
  const list = all.filter((t) => `${t.name} ${t.subject ?? ''} ${t.preview}`.toLowerCase().includes(query.trim().toLowerCase()))
  const preview = all.find((t) => t.id === (previewId || selectedId))
  const canSelect = (t: Template) => channel !== 'whatsapp' || t.status === 'approved'

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{title}</h3>
        <div className="flex items-center gap-2">
          <InputGroup className="w-56">
            <InputGroupAddon><Search /></InputGroupAddon>
            <InputGroupInput placeholder="Search templates" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search templates" />
          </InputGroup>
          {createHref ? (
            <Button variant="outline" nativeButton={false} render={<Link href={createHref} />}><Plus /> {createLabel}</Button>
          ) : onCreate ? (
            <Button variant="outline" onClick={onCreate}><Plus /> {createLabel}</Button>
          ) : null}
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="grid content-start gap-3 sm:grid-cols-2">
          {list.map((t) => {
            const selected = t.id === selectedId
            const vars = templateVars(t.preview).length
            const u = urduProps(t.preview)
            return (
              <Tile key={t.id} selected={selected || t.id === previewId} aria-pressed={t.id === (previewId || selectedId)} onClick={() => setPreviewId(t.id)} className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{t.name}</p>
                    {t.subject && <p className="truncate text-xs text-muted-foreground">Subject: {t.subject}</p>}
                  </div>
                  {selected && <Badge><Check /> Selected</Badge>}
                </div>
                <p {...u} className={cn('line-clamp-2 text-xs text-muted-foreground', u.className)}>{t.preview}</p>
                <div className="flex flex-wrap items-center gap-1.5">
                  {t.status && <StatusBadge status={t.status} />}
                  <Badge variant="outline">{t.language}</Badge>
                  {channel === 'whatsapp' && <Badge variant="outline">{vars} variable{vars === 1 ? '' : 's'}</Badge>}
                </div>
              </Tile>
            )
          })}
          {list.length === 0 && (
            <div className="col-span-full">
              <EmptyState
                title={query ? 'No templates match your search' : 'No templates for this channel yet'}
                description={query ? `Nothing matches "${query}".` : 'Create a template to reuse it across campaigns.'}
                action={query ? <Button variant="outline" onClick={() => setQuery('')}>Clear search</Button> : createHref ? <Button nativeButton={false} render={<Link href={createHref} />}><Plus /> {createLabel}</Button> : onCreate ? <Button onClick={onCreate}><Plus /> {createLabel}</Button> : undefined}
              />
            </div>
          )}
        </div>

        <aside aria-label="Template preview" className="space-y-3 lg:sticky lg:top-0 lg:self-start lg:border-l lg:pl-4">
          {preview ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">{preview.name}</p>
                {preview.status && <StatusBadge status={preview.status} />}
              </div>
              <TemplatePreviewBody template={preview} channel={channel} />
              {!canSelect(preview) && (
                <p className="text-xs text-destructive">
                  {preview.status === 'rejected' ? 'Rejected by Meta. Edit it in Templates and submit it again.' : 'Still pending approval from Meta. You can use it once it is approved.'}
                </p>
              )}
              <Button className="w-full" disabled={!canSelect(preview) || preview.id === selectedId} onClick={() => onSelect(preview)}>
                {preview.id === selectedId ? <><Check /> Selected</> : 'Use this template'}
              </Button>
            </>
          ) : (
            <p className="py-10 text-center text-sm text-muted-foreground">Select a template in the list to see a full preview.</p>
          )}
        </aside>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  )
}
