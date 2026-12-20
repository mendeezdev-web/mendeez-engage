// Pakistan phone normalisation. Canonical storage form: +923XXXXXXXXX (display: +92 3xx xxxxxxx).

/**
 * Accepts: 0300 1234567, 03001234567, 300-1234567, +92 300 1234567, 0092 300 1234567, 92 300 1234567, (0300) 123-4567.
 * Returns +923XXXXXXXXX or null when it is not a valid Pakistani mobile number.
 */
export function normalizePkPhone(input: string | null | undefined): string | null {
  if (!input) return null
  let d = String(input).replace(/[^\d+]/g, '')
  if (d.startsWith('+')) d = d.slice(1)
  if (d.startsWith('0092')) d = d.slice(4)
  else if (d.startsWith('92') && d.length >= 12) d = d.slice(2)
  else if (d.startsWith('0')) d = d.slice(1)
  // now we expect 3XXXXXXXXX (10 digits, mobile range 30x-34x)
  if (!/^3[0-4]\d{8}$/.test(d)) return null
  return `+92${d}`
}

/** +923001234567 -> "+92 300 1234567" (the display format used across the product). */
export function formatPkPhone(e164: string | null | undefined): string {
  const m = /^\+92(3\d{2})(\d{7})$/.exec(e164 ?? '')
  return m ? `+92 ${m[1]} ${m[2]}` : e164 ?? ''
}

/** WhatsApp Cloud API wants digits only, no plus sign. */
export function toWhatsAppId(e164: string): string {
  return e164.replace(/^\+/, '')
}

export function normalizeEmail(input: string | null | undefined): string | null {
  if (!input) return null
  const e = String(input).trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null
}
