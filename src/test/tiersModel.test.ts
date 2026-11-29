// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { combine, isShown, tierOf, valueRange, type LeaderRating } from '../tiers/model'
import snapshot from '../tiers/tiers.json'

const leader = (over: Partial<LeaderRating> = {}): LeaderRating => ({
  set: 'SOR', number: '009', name: 'Leia Organa', subtitle: 'Alliance General',
  aspects: ['Command', 'Heroism'], greedy: [50, 50, 50, 50], beamReply: [50], ...over,
})

describe('combining the two models', () => {
  /**
   * Each model counts equally, whatever its suite count: the greedy mean over its four suites and
   * the beam-reply mean over its one are averaged, so the one beam suite weighs as much as all four.
   */
  it('averages the model means, not the suites', () => {
    const { mean } = combine([[60, 70, 80, 90], [40]])
    expect(mean).toBeCloseTo((75 + 40) / 2, 10)
    // Per suite it would have been (60+70+80+90+40)/5 = 68.
    expect(mean).not.toBeCloseTo(68, 1)
  })

  /** The spread weights each greedy suite 1/8 and the beam suite 1/2 about that mean. */
  it('weights the spread per model: 1/8 a greedy suite, 1/2 the beam suite', () => {
    const greedy = [60, 70, 80, 90]
    const beam = [40]
    const mean = (75 + 40) / 2
    const variance = greedy.reduce((s, x) => s + (x - mean) ** 2 / 8, 0) + (40 - mean) ** 2 / 2
    expect(combine([greedy, beam]).sd).toBeCloseTo(Math.sqrt(variance), 10)
  })

  it('reads zero spread when every reading agrees', () => {
    expect(combine([[55, 55, 55, 55], [55]])).toEqual({ mean: 55, sd: 0 })
  })

  it('leaves out a model with no readings rather than reading it as 0%', () => {
    expect(combine([[60, 70], []])).toEqual({ mean: 65, sd: 5 })
  })
})

describe('tiers', () => {
  it('puts a mean in the band it falls in, the lower bound inclusive', () => {
    const cases: Array<[number, string]> = [
      [85, 'S'], [70, 'S'], [69.99, 'A'], [60, 'A'], [59.9, 'B'], [50, 'B'],
      [49.9, 'C'], [40, 'C'], [39.9, 'D'], [25, 'D'], [24.9, 'E'], [3, 'E'],
    ]
    for (const [mean, tier] of cases) expect([mean, tierOf(mean)]).toEqual([mean, tier])
  })
})

describe('filters', () => {
  const all = new Set(['SOR', 'SHD'])

  it('shows a leader when any of its aspects is selected', () => {
    const l = leader({ aspects: ['Command', 'Heroism'] })
    expect(isShown(l, all, new Set(['Heroism']))).toBe(true)
    expect(isShown(l, all, new Set(['Command', 'Villainy']))).toBe(true)
    expect(isShown(l, all, new Set(['Villainy', 'Aggression']))).toBe(false)
    expect(isShown(l, all, new Set())).toBe(false)
  })

  it('shows a leader only when its set is selected', () => {
    const l = leader({ set: 'TWI' })
    expect(isShown(l, all, new Set(['Command']))).toBe(false)
    expect(isShown(l, new Set(['TWI']), new Set(['Command']))).toBe(true)
  })
})

describe('the vertical range', () => {
  it('covers only what the leaders shown occupy, with a margin', () => {
    expect(valueRange([{ mean: 50, sd: 5 }, { mean: 62.4, sd: 3.3 }])).toEqual({ lo: 43, hi: 68 })
  })
})

describe('the committed snapshot', () => {
  it('holds ten sets in release order', () => {
    expect(snapshot.sets).toEqual(['SOR', 'SHD', 'TWI', 'JTL', 'LOF', 'SEC', 'LAW', 'ASH', 'HMW', 'IC27'])
  })

  it('gives every leader four greedy suites and one beam-reply suite, and its card', () => {
    expect(snapshot.models.map(m => [m.key, m.suites])).toEqual([['greedy', 4], ['beamReply', 1]])
    expect(snapshot.leaders.length).toBeGreaterThan(150)
    for (const l of snapshot.leaders as LeaderRating[]) {
      expect(snapshot.sets).toContain(l.set)
      expect(l.number).toMatch(/^\d{3}$/)
      expect(l.name.length).toBeGreaterThan(0)
      expect(l.aspects.length).toBeGreaterThan(0)
      expect(l.greedy).toHaveLength(4)
      expect(l.beamReply).toHaveLength(1)
      for (const r of [...l.greedy, ...l.beamReply]) expect(r).toBeGreaterThan(0)
    }
  })

  it('has every set rated', () => {
    for (const set of snapshot.sets) {
      expect(snapshot.leaders.filter(l => l.set === set).length, set).toBeGreaterThanOrEqual(8)
    }
  })
})
