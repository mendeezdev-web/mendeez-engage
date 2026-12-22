"use client"

import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { BarChart3, Settings2 } from 'lucide-react'
import { PageHeader } from '@/components/app/page-header'
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/breadcrumb'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/app/empty-state'
import { ErrorState } from '@/components/app/error-state'
import { SectionCard } from '@/components/app/section-card'
import { JourneyEditor } from './JourneyEditor'
import { useJourneyOptions, useJourneyRecord } from './store'

export default function JourneyBuilderPage() {
  const { id } = useParams<{ id: string }>()
  const { data: rec, error, loading, reload } = useJourneyRecord(id)
  useJourneyOptions() // loads the template library so WhatsApp approval can be checked in the editor
  const router = useRouter()

  if (!rec) {
    return (
      <div>
        <PageHeader title="Journey builder" />
        <SectionCard>
          {loading ? <Skeleton className="h-96 w-full" />
            : error && !/not found/i.test(error) ? <ErrorState title="Could not load this journey" description={error} onRetry={reload} />
            : <EmptyState title="Journey not found" description="It may have been deleted, or the link is wrong." action={<Button nativeButton={false} render={<Link href="/journeys" />}>Back to journeys</Button>} />}
        </SectionCard>
      </div>
    )
  }

  return (
    <div>
      <Breadcrumb className="mb-3">
        <BreadcrumbList>
          <BreadcrumbItem><BreadcrumbLink render={<Link href="/journeys" />}>Journeys</BreadcrumbLink></BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem><BreadcrumbLink render={<Link href={rec.status === 'draft' ? `/journeys/new?draft=${rec.id}` : `/journeys/${rec.id}`} />}>{rec.name}</BreadcrumbLink></BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem><BreadcrumbPage>Builder</BreadcrumbPage></BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      <PageHeader
        title={rec.name}
        description="Drag blocks onto a + between blocks. Click a block to edit its settings."
        actions={
          <>
            <Button variant="outline" nativeButton={false} render={<Link href={`/journeys/new?draft=${rec.id}&step=1`} />}><Settings2 className="size-4" /> Journey settings</Button>
            {rec.status !== 'draft' && <Button variant="outline" nativeButton={false} render={<Link href={`/journeys/${rec.id}`} />}><BarChart3 className="size-4" /> View report</Button>}
          </>
        }
      />
      <JourneyEditor key={rec.id} rec={rec} onReload={reload} heightClass="h-[calc(100vh-21rem)] min-h-[560px]" onPublished={() => router.push(`/journeys/${rec.id}`)} />
    </div>
  )
}
