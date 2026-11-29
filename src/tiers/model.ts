/**
 * What the tiers page shows for a leader: one rating from two AI models, and the tier it falls in.
 * The data is the snapshot `scripts/export-tiers.mjs` writes to tiers.json.
 */

export interface LeaderRating {
  set: string
  number: string
  name: string
  subtitle: string
  aspects: string[]
  /** Win rate (%) in each greedy suite. */
  greedy: number[]
  /** Win rate (%) in each beam-reply suite. */
  beamReply: number[]
}

export type Tier = 'S' | 'A' | 'B' | 'C' | 'D' | 'E'

/** Each tier's lower bound on the mean, best first. E has none. */
export const TIERS: ReadonlyArray<{ tier: Tier; min: number }> = [
  { tier: 'S', min: 70 },
  { tier: 'A', min: 60 },
  { tier: 'B', min: 50 },
  { tier: 'C', min: 40 },
  { tier: 'D', min: 25 },
  { tier: 'E', min: -Infinity },
]

/** The band a mean falls in, its lower bound inclusive. */
export function tierOf(mean: number): Tier {
  return TIERS.find(t => mean >= t.min)!.tier
}

/**
 * One rating from several models' suites, **each model weighted equally** however many suites it ran:
 * the mean is the average of the model means, and the spread is the standard deviation of every
 * reading about that mean, each weighted by its model's share split over its suites (four greedy
 * suites at 1/8 each and one beam-reply suite at 1/2). A model with no readings is left out.
 */
export function combine(models: number[][]): { mean: number; sd: number } {
  const used = models.filter(m => m.length > 0)
  if (used.length === 0) return { mean: NaN, sd: NaN }
  const share = 1 / used.length
  const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length
  const mean = used.reduce((s, m) => s + share * avg(m), 0)
  const variance = used.reduce((s, m) => s + m.reduce((t, x) => t + (share / m.length) * (x - mean) ** 2, 0), 0)
  return { mean, sd: Math.sqrt(variance) }
}

/** A leader shows when its set is selected and **any** of its aspects is. */
export function isShown(leader: LeaderRating, sets: ReadonlySet<string>, aspects: ReadonlySet<string>): boolean {
  return sets.has(leader.set) && leader.aspects.some(a => aspects.has(a))
}

/** The span of win rate the chart draws: what the leaders shown reach, two points either side. */
export function valueRange(points: ReadonlyArray<{ mean: number; sd: number }>): { lo: number; hi: number } {
  const lows = points.map(p => p.mean - p.sd)
  const highs = points.map(p => p.mean + p.sd)
  return { lo: Math.floor(Math.min(...lows)) - 2, hi: Math.ceil(Math.max(...highs)) + 2 }
}
