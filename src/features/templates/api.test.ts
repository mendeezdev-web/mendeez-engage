import { describe, expect, it } from 'vitest'
import { emailDocFromRow, emailToPayload, popupDocFromRow, popupToPayload, waFromRow, waToPayload, type TemplateFull } from './api'
import { emptyDoc } from './email/model'
import { blankPopup } from './popup/model'
import { blankWa } from './whatsapp/model'

const row = (over: Partial<TemplateFull> = {}): TemplateFull => ({
  id: 'x', name: 'order_update', channel: 'whatsapp', folder: 'Orders', language: 'English', subject: null, preview: '', status: 'draft', rejectReason: null,
  waTemplateName: null, category: 'utility', isReusableBlock: false, createdAt: '', updatedAt: '', preheader: null, body: 'Hi {{1}}', design: null, html: null,
  header: null, footer: null, buttons: [], variables: [{ key: '1', field: 'first_name', fallback: 'there' }], translations: {}, waMetaId: null, ...over,
})

describe('WhatsApp conversion', () => {
  it('round-trips the editor model without losing variables or buttons', () => {
    const t = { ...blankWa(), vars: { 1: { field: 'first_name', fallback: 'there' } } }
    const back = waFromRow(row({ ...(waToPayload(t, 'Orders') as object), channel: 'whatsapp', status: 'draft', variables: waToPayload(t, 'Orders').variables as never, buttons: waToPayload(t, 'Orders').buttons as never, header: null, footer: t.footer, category: t.category, body: t.body, name: t.name }))
    expect(back.vars).toEqual(t.vars)
    expect(back.buttons).toEqual(t.buttons)
    expect(back.status).toBe('draft')
  })
  it('never sends a status to the server', () => {
    const payload = waToPayload({ ...blankWa(), status: 'approved' }, 'Orders')
    expect(JSON.stringify(payload)).not.toMatch(/status|approved/)
  })
  it('shows what Meta says and nothing else', () => {
    expect(waFromRow(row({ status: 'rejected', rejectReason: 'INVALID_FORMAT' }))).toMatchObject({ status: 'rejected', rejectionReason: 'INVALID_FORMAT' })
    expect(waFromRow(row({ status: 'draft' })).status).toBe('draft')
  })
})

describe('designs', () => {
  it('falls back to a fresh design when the stored one is missing or damaged', () => {
    expect(emailDocFromRow(row({ design: { nope: true } }), () => emptyDoc()).rows).toEqual([])
    expect(popupDocFromRow(row({ design: null }), () => blankPopup()).format).toBe('centre')
  })
  it('uses a valid stored design as is', () => {
    const doc = emptyDoc()
    expect(emailDocFromRow(row({ design: doc as never }), () => { throw new Error('unused') })).toBe(doc)
  })
  it('email payload carries subject, preheader, design and html; popup payload a preview line', () => {
    const doc = emptyDoc()
    doc.sender.subject = 'Hello'
    expect(emailToPayload(doc, 'Welcome', 'Campaigns', '<p>x</p>')).toMatchObject({ name: 'Welcome', subject: 'Hello', html: '<p>x</p>', design: doc })
    expect(popupToPayload(blankPopup(), 'Pop', 'Acquisition').body).toBeTruthy()
  })
})
