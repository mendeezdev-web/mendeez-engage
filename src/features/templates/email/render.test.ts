import { describe, expect, it } from 'vitest'
import { emptyDoc, newBlock, newRow, type Block } from './model'
import { auditDoc } from './audit'
import { renderBlock, renderEmailHtml, safeHtml } from './render'

const ctx = { device: 'desktop' as const, vars: null }
const html = (b: Block) => renderBlock(b, ctx)
const withProps = (type: Parameters<typeof newBlock>[0], props: Record<string, unknown>) => { const b = newBlock(type); b.props = { ...b.props, ...props }; return b }

// Nothing a user types may become a live tag, attribute or script URL.
const inert = (raw: string) => {
  const out = raw.replace(/="[^"]*"/g, '=""') // attribute values may contain the text; only real attribute names matter
  expect(out).not.toMatch(/<img[^>]*onerror/i)
  expect(out).not.toMatch(/<script/i)
  expect(out).not.toMatch(/<[^>]*[\s"']on\w+\s*=/i)
  expect(raw).not.toMatch(/href="\s*javascript:/i)
}

const PAYLOADS = [
  '<img src=x onerror=alert(1)>',
  "<img src=x onerror='alert(1)'>",
  '<img src=x onerror="alert(1)">',
  '<div onclick=alert(1)>x</div>',
  '<script>alert(1)</script>',
]

describe('email renderer injection', () => {
  it.each(PAYLOADS)('html block and paragraph html are sanitised: %s', (p) => {
    inert(html(withProps('html', { code: p })))
    inert(html(withProps('paragraph', { html: p })))
    const doc = emptyDoc()
    doc.customHtml = p
    inert(renderEmailHtml(doc))
  })

  it('refuses javascript: links, including control-character tricks', () => {
    for (const u of ['javascript:alert(1)', ' JaVa\tScript:alert(1)', 'data:text/html,x']) {
      inert(html(withProps('button', { url: u, actionType: 'website' })))
      expect(html(withProps('paragraph', { html: 'x', link: u }))).toContain('href="#"')
    }
  })

  it('cannot break out of a style attribute', () => {
    const evil = 'red" onmouseover="alert(1)'
    for (const [type, key] of [['paragraph', 'color'], ['button', 'btnBg'], ['button', 'bColor'], ['divider', 'color']] as const) {
      const out = html(withProps(type, { [key]: evil, bW: 2 }))
      expect(out).not.toContain('" onmouseover')
      inert(out)
    }
    const b = withProps('paragraph', { html: 'x' })
    b.props.bg = evil
    inert(html(b))
  })

  it('escapes mailto and tel hrefs', () => {
    const out = html(withProps('button', { actionType: 'email', url: 'a@b.c" onclick="x' }))
    expect(out).not.toContain('" onclick')
  })

  it('escapes markup in merge-tag values', () => {
    const b = withProps('paragraph', { html: 'Hi {{first_name}}', link: 'https://x.test/?n={{first_name}}' })
    const out = renderBlock(b, { device: 'desktop', vars: { first_name: '<img src=x onerror=alert(1)>"' } })
    expect(out).not.toContain('<img')
    expect(out).toContain('&lt;img')
    inert(out)
    const doc = emptyDoc()
    doc.rows = [newRow('1', undefined, [b])]
    inert(renderEmailHtml(doc, { vars: { first_name: '<script>x</script>' } }))
  })

  it('safeHtml never returns a script', () => {
    for (const p of PAYLOADS) inert(safeHtml(p))
  })
})

describe('email audit', () => {
  it('flags custom HTML without an unsubscribe link, accepts one with', () => {
    const doc = emptyDoc()
    doc.sender.subject = 'Hi'
    doc.customHtml = '<p>Click here to unsubscribe</p>'
    expect(auditDoc(doc).some((i) => i.id === 'unsub')).toBe(true)
    doc.customHtml = '<p><a href="{{unsubscribe_url}}">Leave</a></p>'
    expect(auditDoc(doc).some((i) => i.id === 'unsub')).toBe(false)
  })
})

describe('without Shopify products', () => {
  it('renders a labelled placeholder and the audit warns', () => {
    const b = withProps('products', { source: 'selected', productIds: [], perRow: 2 })
    expect(html(b)).toContain('Product placeholder')
    const doc = emptyDoc()
    doc.sender.subject = 'Hi'
    doc.rows = [newRow('1', undefined, [b])]
    expect(auditDoc(doc).some((i) => i.id === 'prodnone-' + b.id)).toBe(true)
  })
  it('shows a placeholder for an image block with no source', () => {
    expect(html(withProps('image', { src: '' }))).not.toContain('<img')
  })
})
