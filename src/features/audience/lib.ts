// CSV / Excel helpers, phone normalisation and date formatting for the audience area (browser only).

/** "2026-12-20..." -> "20 Dec 2026". Dates are calendar days, shown in UTC so they never shift. */
export const fmtDate = (iso?: string | null) => {
  if (!iso) return '—'
  const d = new Date(iso.length === 10 ? iso + 'T00:00:00Z' : iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi' })
}
/** "2026-12-20T09:05:00Z" -> "20 Dec 2026, 14:05" (Pakistan time) */
export const fmtDateTime = (iso?: string | null) => {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Karachi' })
}

export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\ufeff/, '')
  const rows: string[][] = []
  let row: string[] = []
  let cur = ''
  let q = false
  // detect delimiter from header line
  const head = src.split(/\r?\n/)[0] ?? ''
  const delim = (head.match(/;/g)?.length ?? 0) > (head.match(/,/g)?.length ?? 0) ? ';' : (head.match(/\t/g)?.length ?? 0) > (head.match(/,/g)?.length ?? 0) ? '\t' : ','
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (q) {
      if (ch === '"') { if (src[i + 1] === '"') { cur += '"'; i++ } else q = false } else cur += ch
    } else if (ch === '"') q = true
    else if (ch === delim) { row.push(cur); cur = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(cur); cur = ''
      if (row.some((c) => c.trim() !== '')) rows.push(row)
      row = []
    } else cur += ch
  }
  row.push(cur)
  if (row.some((c) => c.trim() !== '')) rows.push(row)
  return rows
}

// --- minimal .xlsx reader (zip + shared strings + first sheet) using the browser's DecompressionStream
async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw')
  const buf = new Uint8Array(data).buffer as ArrayBuffer
  const stream = new Blob([buf]).stream().pipeThrough(ds)
  return new Uint8Array(await new Response(stream).arrayBuffer())
}
async function unzip(buf: ArrayBuffer): Promise<Map<string, Uint8Array>> {
  const dv = new DataView(buf)
  const bytes = new Uint8Array(buf)
  let eocd = -1
  for (let i = bytes.length - 22; i >= 0; i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  if (eocd < 0) throw new Error('Not a valid .xlsx file')
  const count = dv.getUint16(eocd + 10, true)
  let p = dv.getUint32(eocd + 16, true)
  const out = new Map<string, Uint8Array>()
  for (let n = 0; n < count; n++) {
    const method = dv.getUint16(p + 10, true)
    const csize = dv.getUint32(p + 20, true)
    const nlen = dv.getUint16(p + 28, true)
    const elen = dv.getUint16(p + 30, true)
    const clen = dv.getUint16(p + 32, true)
    const lho = dv.getUint32(p + 42, true)
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nlen))
    const lnlen = dv.getUint16(lho + 26, true)
    const lelen = dv.getUint16(lho + 28, true)
    const start = lho + 30 + lnlen + lelen
    const raw = bytes.subarray(start, start + csize)
    if (/^xl\/(sharedStrings\.xml|worksheets\/sheet1\.xml)$/.test(name)) out.set(name, method === 0 ? raw : await inflateRaw(raw))
    p += 46 + nlen + elen + clen
  }
  return out
}
export async function parseXlsx(buf: ArrayBuffer): Promise<string[][]> {
  const files = await unzip(buf)
  const sheet = files.get('xl/worksheets/sheet1.xml')
  if (!sheet) throw new Error('Could not find the first worksheet')
  const dec = new TextDecoder()
  const parser = new DOMParser()
  const shared: string[] = []
  const ss = files.get('xl/sharedStrings.xml')
  if (ss) {
    const doc = parser.parseFromString(dec.decode(ss), 'application/xml')
    doc.querySelectorAll('si').forEach((si) => shared.push(Array.from(si.querySelectorAll('t')).map((t) => t.textContent ?? '').join('')))
  }
  const doc = parser.parseFromString(dec.decode(sheet), 'application/xml')
  const rows: string[][] = []
  doc.querySelectorAll('sheetData > row').forEach((r) => {
    const row: string[] = []
    r.querySelectorAll('c').forEach((c) => {
      const ref = c.getAttribute('r') ?? ''
      const letters = ref.replace(/\d/g, '')
      let col = 0
      for (const ch of letters) col = col * 26 + (ch.charCodeAt(0) - 64)
      col -= 1
      const t = c.getAttribute('t')
      let val = ''
      if (t === 's') val = shared[Number(c.querySelector('v')?.textContent ?? 0)] ?? ''
      else if (t === 'inlineStr') val = c.querySelector('t')?.textContent ?? ''
      else val = c.querySelector('v')?.textContent ?? ''
      while (row.length < col) row.push('')
      row[col] = val
    })
    if (row.some((x) => x.trim() !== '')) rows.push(row)
  })
  return rows
}

export async function readTable(file: File): Promise<string[][]> {
  const name = file.name.toLowerCase()
  if (name.endsWith('.xlsx')) return parseXlsx(await file.arrayBuffer())
  if (name.endsWith('.xls')) throw new Error('Legacy .xls files are not supported. Save the sheet as .xlsx or .csv and try again.')
  return parseCsv(await file.text())
}

// --- phone normalisation to +92 3xx xxxxxxx
export function normalizePhone(raw: string): string | null {
  let d = raw.replace(/[^\d+]/g, '')
  if (d.startsWith('+')) d = d.slice(1)
  if (d.startsWith('0092')) d = d.slice(4)
  else if (d.startsWith('92') && d.length >= 12) d = d.slice(2)
  else if (d.startsWith('0')) d = d.slice(1)
  if (!/^3\d{9}$/.test(d)) return null
  return `+92 ${d.slice(0, 3)} ${d.slice(3)}`
}
export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)
