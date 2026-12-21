const DASH = '\u2013'

/** Currency, e.g. "Rs 4,900". Non-finite input renders as an en dash. */
export const fmtRs = (n: number) => (Number.isFinite(n) ? `Rs ${n.toLocaleString('en-PK')}` : DASH)

/** Plain number with en-PK grouping. Non-finite input renders as an en dash. */
export const fmtNum = (n: number) => (Number.isFinite(n) ? n.toLocaleString('en-PK') : DASH)

/** Percentage of num/den with `digits` decimals. Returns an en dash when den is 0 or the result is not finite. */
export const fmtPct = (num: number, den: number, digits = 1) => {
  if (!den) return DASH
  const v = (num / den) * 100
  return Number.isFinite(v) ? `${v.toFixed(digits)}%` : DASH
}
