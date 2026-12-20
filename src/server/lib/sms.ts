// SMS length / segment counting. Requirements: one part = 160 characters in English, 70 in Urdu script.
// Multi-part messages use 153 / 67 characters per part (concatenation header), which is what operators bill.

const GSM7 = new Set(
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà'.split(''),
)
const GSM7_EXT = new Set('^{}\\[~]|€'.split(''))

export interface SmsInfo {
  encoding: 'GSM-7' | 'Unicode'
  length: number
  parts: number
  perPart: number
  overOnePart: boolean
}

export function smsInfo(text: string): SmsInfo {
  const chars = Array.from(text)
  let gsmLen = 0
  let unicode = false
  for (const ch of chars) {
    if (GSM7.has(ch)) gsmLen += 1
    else if (GSM7_EXT.has(ch)) gsmLen += 2
    else { unicode = true; break }
  }
  if (!unicode) {
    const parts = gsmLen <= 160 ? 1 : Math.ceil(gsmLen / 153)
    return { encoding: 'GSM-7', length: gsmLen, parts: Math.max(parts, gsmLen ? parts : 1), perPart: parts === 1 ? 160 : 153, overOnePart: parts > 1 }
  }
  const len = chars.length // Unicode: UTF-16 code units; astral chars (emoji) count 2
  const units = chars.reduce((n, c) => n + (c.codePointAt(0)! > 0xffff ? 2 : 1), 0)
  const parts = units <= 70 ? 1 : Math.ceil(units / 67)
  return { encoding: 'Unicode', length: len, parts, perPart: parts === 1 ? 70 : 67, overOnePart: parts > 1 }
}

/** Marketing SMS must carry an opt-out line. Added automatically unless already present. */
export function withOptOut(text: string, line = 'Reply STOP to unsubscribe'): string {
  return /\bSTOP\b/i.test(text) ? text : `${text.trimEnd()}\n${line}`
}
