import { describe, beforeAll } from 'vitest'
import type { GameState } from '../engine/types'
import { probeGames, quietActionPositions, choicePositions } from './helpers/hiddenInformation'
import { every, itReadsNothingHidden } from './helpers/hiddenInformationSamples'

/**
 * The hidden-information probe over a sample of the shipped bot's decisions on the bench deck.
 *
 * `aiHiddenInformation.test.ts` says what the probe is and runs it on a handful of positions on every
 * push. This and `aiHiddenInformationCoverage.test.ts` make the same assertion at a size that takes
 * minutes, and `aiHiddenInformationRegistry.test.ts` makes it of every registered bot.
 *
 * The samples are fixed strides through fixed games. The offset of the ordinary decisions was chosen so
 * that the sample holds positions the search that reads everything changed its move on (36, 84 and 96,
 * all for the opponent's hand): a sample that search would have passed is not a guard.
 */
let mirror: GameState[]
beforeAll(() => { mirror = probeGames('mirror') }, 300_000)

describe('the shipped bot, over a sample of real decisions on the bench deck', () => {
  itReadsNothingHidden([
    ['ordinary decisions', () => every(quietActionPositions(mirror), 12, 0), 13],
    ['choice answers', () => every(choicePositions(mirror), 6, 0), 9],
  ])
})
