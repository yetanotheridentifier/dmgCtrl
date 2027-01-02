import { describe, it, expect, beforeAll } from 'vitest'
import type { GameState } from '../engine/types'
import { resolveAi, aiNames } from '../ai/registry'
import { probeGames, quietActionPositions, probeHidden, found, type HiddenZone } from './helpers/hiddenInformation'

/**
 * The hidden-information probe over every bot the registry names, on the positions where a search
 * reading the whole state is known to change its move. `aiHiddenInformation.test.ts` says what the
 * probe is; `aiHiddenInformationMirror.test.ts` and `aiHiddenInformationCoverage.test.ts` ask it of the
 * shipped bot over a wider sample.
 */

/**
 * The registered bots that read the whole state ON PURPOSE, each the control for one fix. They are
 * the only names allowed to change a move with a hidden card, and they are held to doing so: a
 * control that stopped reading would be compared with its arm and report a clean null.
 */
const READS_EVERYTHING = ['beam-reply-omniscient', 'beam-reply-unredacted']

/**
 * Bots whose move may still follow the order of THEIR OWN deck, which no player knows either.
 *
 * `greedy-baseline` is a frozen reference, frozen in what it reads as well as in how it scores: it
 * resolves each candidate on the real state, so a move that draws is scored holding the card actually
 * on top. The opponent's side it is held to like everything else.
 */
const READS_OWN_DECK = ['greedy-baseline']

/**
 * Quiet positions of the mirror probe games where the reading search changes its move: with the
 * opponent's hand and their deck's order on 118 and 142, with its own deck's order on 145.
 */
const KNOWN = [118, 142, 145]
const THEIRS: HiddenZone[] = ['theirHand', 'theirDeckOrder', 'theirResources']

let known: GameState[]
beforeAll(() => {
  const quiet = quietActionPositions(probeGames('mirror'))
  known = KNOWN.map(i => quiet[i])
}, 300_000)

describe('every registered bot', () => {
  const fair = aiNames().filter(name => !READS_EVERYTHING.includes(name))

  it.each(fair)('%s plays the same move whatever the opponent holds, has resourced or will draw', name => {
    const counts = probeHidden(resolveAi(name), known, THEIRS)
    expect(found(counts, 'changed', KNOWN)).toEqual({})
    expect(found(counts, 'revalued', KNOWN)).toEqual({})
  }, 300_000)

  it.each(fair.filter(name => !READS_OWN_DECK.includes(name)))('%s plays the same move whatever order its own deck is in', name => {
    const counts = probeHidden(resolveAi(name), known, ['ownDeckOrder'])
    expect(found(counts, 'changed', KNOWN)).toEqual({})
    expect(found(counts, 'revalued', KNOWN)).toEqual({})
  }, 300_000)

  it.each(READS_EVERYTHING)('%s, a control, still reads what it is the control for', name => {
    const counts = probeHidden(resolveAi(name), known)
    const moved = found(counts, 'changed', KNOWN)
    // Each is a different search, so which positions move differs; that each zone moves one does not.
    expect(Object.keys(moved).sort()).toEqual(['ownDeckOrder', 'theirDeckOrder', 'theirHand'])
  }, 300_000)
})
