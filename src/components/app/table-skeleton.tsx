import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

const WIDTHS = ['w-3/4', 'w-1/2', 'w-2/3', 'w-1/3', 'w-5/6', 'w-1/4']

/**
 * Loading placeholder shaped like a table. Props: rows (default 6), columns (default 5), header (default true).
 * Renders a real Table with aria-busy so layout does not jump when data arrives.
 */
export function TableSkeleton({ rows = 6, columns = 5, header = true }: { rows?: number; columns?: number; header?: boolean }) {
  return (
    <Table aria-busy="true" aria-label="Loading">
      {header && (
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {Array.from({ length: columns }, (_, c) => <TableHead key={c}><Skeleton className="h-3 w-16" /></TableHead>)}
          </TableRow>
        </TableHeader>
      )}
      <TableBody>
        {Array.from({ length: rows }, (_, r) => (
          <TableRow key={r} className="hover:bg-transparent">
            {Array.from({ length: columns }, (_, c) => <TableCell key={c}><Skeleton className={`h-4 ${WIDTHS[(r + c * 2) % WIDTHS.length]}`} /></TableCell>)}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
