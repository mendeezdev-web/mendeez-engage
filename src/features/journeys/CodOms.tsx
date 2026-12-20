"use client"

import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { COD_OMS_TABLE, COD_RULES } from './templates'

/** What each customer answer does in the OMS, plus the COD journey rules. */
export function CodOmsTable() {
  return (
    <div className="space-y-4">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Customer answer</TableHead>
            <TableHead>OMS update</TableHead>
            <TableHead>Message back to the customer</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {COD_OMS_TABLE.map((r) => (
            <TableRow key={r.answer}>
              <TableCell className="font-medium">{r.answer}</TableCell>
              <TableCell className="whitespace-normal">
                <Badge variant="secondary">{r.tag}</Badge>
                <p className="mt-1 text-xs text-muted-foreground">{r.detail}</p>
              </TableCell>
              <TableCell className="whitespace-normal">{r.reply}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <ul className="list-disc space-y-1.5 pl-5 text-sm">
        {COD_RULES.map((r) => <li key={r}>{r}</li>)}
      </ul>
    </div>
  )
}
