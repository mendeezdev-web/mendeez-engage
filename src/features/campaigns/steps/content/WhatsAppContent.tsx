"use client"

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { fmtNum, fmtRs } from '@/lib/format'
import { MESSAGE_COST, VARIABLE_FIELDS, VARIABLE_FIELD_BY_TAG, costEstimate, getTemplate, templateVars } from '../../data'
import { Field, Panel, Setting } from '../../kit'
import { WhatsAppPreview } from '../../previews'
import { TestSend } from '../PreviewTest'
import TemplatePicker from '../TemplatePicker'
import type { StepProps } from '../types'
import { SimpleSelect } from '@/components/app/simple-select'

export default function WhatsAppContent({ draft, errors, patch, audience }: StepProps) {
  const wa = draft.content.whatsapp
  const set = (p: Partial<typeof wa>) => patch('content', { whatsapp: { ...wa, ...p } })
  const template = getTemplate(wa.templateId)
  const vars = templateVars(template?.preview ?? '')
  const utility = template?.folder === 'Orders'
  const cost = costEstimate(draft, audience)

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="space-y-6">
        <Panel
          title="WhatsApp template"
          description="Only templates approved by Meta can be sent. Pick one, or create a new template and submit it for approval."
        >
          <TemplatePicker
            channel="whatsapp"
            title="Approved templates"
            selectedId={wa.templateId}
            error={errors.template}
            createHref="/templates/whatsapp/new"
            onSelect={(t) => {
              const initial: Record<string, { field: string; fallback: string }> = {}
              for (const v of templateVars(t.preview)) initial[v] = { field: VARIABLE_FIELD_BY_TAG[v] ?? '', fallback: v === '{{name}}' ? 'there' : '' }
              patch('content', { templateId: t.id, whatsapp: { ...wa, templateId: t.id, vars: initial } })
            }}
          />
        </Panel>

        {template && (
          <Panel title="Variable mapping" description="Map each template variable to a profile or order field, with a fallback used when the field is empty.">
            {vars.length === 0 ? (
              <p className="text-sm text-muted-foreground">This template has no variables.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Variable</TableHead>
                    <TableHead>Maps to</TableHead>
                    <TableHead>Fallback value</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {vars.map((v) => (
                    <TableRow key={v}>
                      <TableCell className="align-top font-mono text-xs">{v}</TableCell>
                      <TableCell className="align-top">
                        <Field error={errors[`var-${v}`]}>
                          <SimpleSelect
                            value={wa.vars[v]?.field ?? ''}
                            onChange={(f) => set({ vars: { ...wa.vars, [v]: { field: f, fallback: wa.vars[v]?.fallback ?? '' } } })}
                            options={VARIABLE_FIELDS}
                            placeholder="Choose field"
                            invalid={!!errors[`var-${v}`]}
                          />
                        </Field>
                      </TableCell>
                      <TableCell className="align-top">
                        <Input
                          value={wa.vars[v]?.fallback ?? ''}
                          placeholder="e.g. there"
                          aria-label={`Fallback for ${v}`}
                          onChange={(e) => set({ vars: { ...wa.vars, [v]: { field: wa.vars[v]?.field ?? '', fallback: e.target.value } } })}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Panel>
        )}

        <Panel title="Delivery options">
          <Setting title="Fall back to SMS if the number is not on WhatsApp" description="The same message is sent by SMS automatically. Numbers that fail are marked on the customer profile.">
            <Switch checked={wa.smsFallback} onCheckedChange={(v) => set({ smsFallback: v })} aria-label="SMS fallback" />
          </Setting>
          <Alert>
            <AlertTitle>Only reachable customers are counted</AlertTitle>
            <AlertDescription>Customers need a valid WhatsApp number and WhatsApp opt-in. Replies and button taps arrive in the shared inbox, linked to this campaign.</AlertDescription>
          </Alert>
        </Panel>
      </div>

      <div className="space-y-6">
        <WhatsAppPreview template={template} vars={wa.vars} />
        <Panel title="Estimated cost">
          <p className="text-2xl font-semibold tabular-nums">{fmtRs(cost)}</p>
          <p className="text-xs text-muted-foreground">
            {fmtNum(audience)} recipients × {fmtRs(utility ? MESSAGE_COST.whatsappUtility : MESSAGE_COST.whatsappMarketing)} ({utility ? 'Utility' : 'Marketing'} category price from Meta).
          </p>
        </Panel>
        <Panel title="Test send" description="Send to one or more WhatsApp numbers.">
          <TestSend channel="whatsapp" initial={wa.testNumbers} onChange={(v) => set({ testNumbers: v })} />
        </Panel>
      </div>
    </div>
  )
}
