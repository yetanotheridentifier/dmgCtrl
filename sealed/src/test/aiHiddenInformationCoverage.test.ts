import { describe, beforeAll } from 'vitest'
import type { GameState } from '../engine/types'
import { probeGames, quietActionPositions, choicePositions } from './helpers/hiddenInformation'
import { every, itReadsNothingHidden } from './helpers/hiddenInformationSamples'

/**
 * The hidden-information probe over a sample of the shipped bot's decisions on the coverage decks: the
 * same as `aiHiddenInformationMirror.test.ts`, on decks that hold events, upgrades and the cards that
 * search, draw and discard. The ordinary decisions include 25, 57, 105, 121 and 153, where the search
 * that reads everything changed its move for the opponent's hand.
 */
let coverage: GameState[]
beforeAll(() => { coverage = probeGames('coverage') }, 300_000)

describe('the shipped bot, over a sample of real decisions on the coverage decks', () => {
  itReadsNothingHidden([
    ['ordinary decisions', () => every(quietActionPositions(coverage), 16, 9), 10],
    ['choice answers', () => every(choicePositions(coverage), 6, 0), 9],
  ])
})
