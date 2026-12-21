"use client"
import { useRef, useState } from 'react'
import { ImageIcon, Upload } from 'lucide-react'
import { Tile } from '@/components/app/tile'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ConnectShopify } from '../chrome'
import { imageLibrary, productImages } from '../data'
import { useEditorEnv } from './context'

/** Upload, library or URL — used by Image, Video thumbnail and row backgrounds. */
export function ImagePicker({ value, onChange }: { value: string; onChange: (url: string) => void }) {
  const env = useEditorEnv()
  const [open, setOpen] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const pick = (u: string) => { onChange(u); setOpen(false) }
  const grid = (items: { id: string; name: string; url: string }[]) => (
    <div className="grid grid-cols-3 gap-2">
      {items.map((i) => (
        <Tile key={i.id} onClick={() => pick(i.url)} className="overflow-hidden p-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={i.url} alt={i.name} className="aspect-square w-full object-cover" />
          <span className="block truncate px-2 py-1.5 text-xs text-muted-foreground">{i.name}</span>
        </Tile>
      ))}
    </div>
  )
  return (
    <div className="space-y-2">
      {value && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={value} alt="" className="h-20 w-full rounded-lg border object-cover" />
      )}
      <Input aria-label="Image URL" value={value} placeholder="https://..." onChange={(e) => onChange(e.target.value)} />
      <div className="flex gap-2">
        <input ref={file} type="file" accept="image/*" aria-label="Choose an image to upload" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) { env.addUpload(f); } e.target.value = '' }} />
        <Button type="button" variant="outline" size="sm" onClick={() => file.current?.click()}><Upload /> Upload</Button>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger render={<Button type="button" variant="outline" size="sm" />}><ImageIcon /> Library</DialogTrigger>
          <DialogContent className="sm:max-w-xl">
            <DialogHeader><DialogTitle>Choose an image</DialogTitle><DialogDescription>Shared image library, your uploads, or Shopify product images.</DialogDescription></DialogHeader>
            <Tabs defaultValue="library">
              <TabsList><TabsTrigger value="library">Library</TabsTrigger><TabsTrigger value="uploads">Uploads ({env.uploads.length})</TabsTrigger><TabsTrigger value="shopify">Shopify products</TabsTrigger></TabsList>
              <TabsContent value="library" className="max-h-80 overflow-y-auto pt-2">{grid(imageLibrary)}</TabsContent>
              <TabsContent value="uploads" className="max-h-80 overflow-y-auto pt-2">{env.uploads.length ? grid(env.uploads) : <p className="py-8 text-center text-sm text-muted-foreground">No uploads yet. Choose Upload to add one.</p>}</TabsContent>
              <TabsContent value="shopify" className="max-h-80 overflow-y-auto pt-2">{productImages.length ? grid(productImages) : <ConnectShopify />}</TabsContent>
            </Tabs>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  )
}
