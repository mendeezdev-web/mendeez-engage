"use client"

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { fmtNum, fmtRs } from '@/lib/format'
import { useCampaignOptions } from '../../api'
import { MESSAGE_COST, costEstimate, templateVars, waVarsFromTemplate } from '../../data'
import { Panel, Setting } from '../../kit'
import { WhatsAppPreview } from '../../previews'
import { TestSend } from '../PreviewTest'
import TemplatePicker from '../TemplatePicker'
import type { StepProps } from '../types'

export default function WhatsAppContent({ draft, errors, patch, audience }: StepProps) {
  const wa = draft.content.whatsapp
  const set = (p: Partial<typeof wa>) => patch('content', { whatsapp: { ...wa, ...p } })
  const template = useCampaignOptions().getTemplate(wa.templateId)
  const vars = templateVars(template?.preview ?? '')
  const mapping = waVarsFromTemplate(template)
  const utility = template?.folder === 'Orders'
  const cost = costEstimate(draft, audience, utility)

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
            onSelect={(t) => patch('content', { templateId: t.id, whatsapp: { ...wa, templateId: t.id } })}
          />
        </Panel>

        {template && (
          <Panel title="Variables" description="Each variable is filled from the customer's profile when the message is sent. The mapping and fallback belong to the template and are edited in Templates.">
            {vars.length === 0 ? (
              <p className="text-sm text-muted-foreground">This template has no variables.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Variable</TableHead>
                    <TableHead>Filled from</TableHead>
                    <TableHead>Fallback value</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {vars.map((v) => (
                    <TableRow key={v}>
                      <TableCell className="font-mono text-xs">{v}</TableCell>
                      <TableCell>{mapping[v]?.field ? mapping[v].field : <span className="text-muted-foreground">Not mapped</span>}</TableCell>
                      <TableCell>{mapping[v]?.fallback || <span className="text-muted-foreground">None</span>}</TableCell>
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
        <WhatsAppPreview template={template} vars={mapping} />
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
