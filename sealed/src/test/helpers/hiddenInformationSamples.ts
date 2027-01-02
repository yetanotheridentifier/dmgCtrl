import { expect, it } from 'vitest'
import type { GameState } from '../../engine/types'
import { resolveAi } from '../../ai/registry'
import { OPPONENT_AI } from '../../config'
import { HIDDEN_ZONES, probeHidden, found } from './hiddenInformation'

/** A fixed stride through fixed positions. */
export const every = (positions: GameState[], stride: number, offset: number): GameState[] =>
  positions.filter((_, i) => i % stride === offset)

/**
 * Holds the shipped bot to reading nothing hidden over some samples of real decisions, each named, with
 * the size it must come to. One file per set of probe games calls this: a sample costs two to three
 * seconds a position, and only separate files run side by side.
 */
export function itReadsNothingHidden(samples: Array<[name: string, sample: () => GameState[], size: number]>): void {
  it.each(samples)('%s: no move and no value follows a hidden card', (_, sample, size) => {
    const positions = sample()
    expect(positions).toHaveLength(size)
    const counts = probeHidden(resolveAi(OPPONENT_AI), positions)
    expect(found(counts, 'changed')).toEqual({})
    expect(found(counts, 'revalued')).toEqual({})
    for (const zone of HIDDEN_ZONES) expect(counts[zone].asked, zone).toBeGreaterThan(0)
  }, 900_000)
}
