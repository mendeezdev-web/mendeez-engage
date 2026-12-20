// A/B winner selection: 2-4 versions are tested on a share of the audience, the winner (by clicks or revenue)
// is then sent to the rest automatically.

export interface VariantResult {
  versionId: string
  label: string
  sent: number
  clicks: number
  revenue: number
}

export type AbMetric = 'clicks' | 'revenue'

export interface AbDecision {
  winner: VariantResult | null
  /** 'no_data' | 'tie' -> caller falls back to the first version (or waits longer). */
  reason: 'winner' | 'tie' | 'no_data'
  confident: boolean
  scores: Array<{ label: string; rate: number }>
}

/** Per-recipient rate of the chosen metric (click rate, or revenue per recipient). */
export function rateOf(v: VariantResult, metric: AbMetric): number {
  if (v.sent <= 0) return 0
  return (metric === 'clicks' ? v.clicks : v.revenue) / v.sent
}

/** Two-proportion z-test (click rates). |z| >= 1.64 ~ 90% one-sided confidence. */
export function zScore(a: VariantResult, b: VariantResult): number {
  if (a.sent === 0 || b.sent === 0) return 0
  const p1 = a.clicks / a.sent
  const p2 = b.clicks / b.sent
  const p = (a.clicks + b.clicks) / (a.sent + b.sent)
  const se = Math.sqrt(p * (1 - p) * (1 / a.sent + 1 / b.sent))
  return se === 0 ? 0 : (p1 - p2) / se
}

export function pickWinner(variants: VariantResult[], metric: AbMetric, minSentPerVariant = 1): AbDecision {
  const eligible = variants.filter((v) => v.sent >= minSentPerVariant)
  const scores = variants.map((v) => ({ label: v.label, rate: rateOf(v, metric) }))
  if (!eligible.length || eligible.every((v) => rateOf(v, metric) === 0)) {
    return { winner: null, reason: 'no_data', confident: false, scores }
  }
  const ranked = [...eligible].sort((a, b) => rateOf(b, metric) - rateOf(a, metric) || a.label.localeCompare(b.label))
  const top = ranked[0]!
  const second = ranked[1]
  if (second && rateOf(second, metric) === rateOf(top, metric)) {
    // exact tie: deterministic - the lower label (A before B) wins
    return { winner: top, reason: 'tie', confident: false, scores }
  }
  const confident = !second || metric === 'revenue' ? true : Math.abs(zScore(top, second)) >= 1.64
  return { winner: top, reason: 'winner', confident, scores }
}

/** Split a customer list into test slices (one per version) and the holdout that later gets the winner. */
export function splitForTest<T>(items: T[], versions: number, testPercent: number): { slices: T[][]; holdout: T[] } {
  const testSize = Math.min(items.length, Math.floor((items.length * testPercent) / 100))
  const per = Math.floor(testSize / versions)
  const slices: T[][] = []
  for (let i = 0; i < versions; i++) slices.push(items.slice(i * per, (i + 1) * per))
  return { slices, holdout: items.slice(per * versions) }
}
